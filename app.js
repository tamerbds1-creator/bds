// تحضير الكابلات — الموقع
(function () {
  const cfg = window.APP_CONFIG;
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  window.sb = sb;

  const $app = document.getElementById('app');
  const state = { online: navigator.onLine, channel: null, channelVisit: null };

  // ------------------------------------------------------------------ helpers
  const ERR = {
    VISIT_CLOSED: 'الزيارة دي منتهية وللقراءة بس',
    VISIT_NOT_FOUND: 'الزيارة مش موجودة',
    VISIT_NOT_OPEN: 'الزيارة مش مفتوحة',
    LOCATIONS_LOCKED: 'شيت اللوكيشنات اتقفل لأن في خصومات اتعملت في الزيارة دي',
    EMPTY_SHEET: 'مفيش أصناف مفهومة في الشيت',
    NOT_ENOUGH_AT_LOCATION: 'الكمية أكبر من المتبقي في اللوكيشن ده',
    ITEM_NOT_AT_LOCATION: 'الصنف مش موجود في اللوكيشن ده',
    ITEM_NOT_IN_PREP: 'الصنف مش في شيت التحضير',
    NOTHING_TO_TAKE: 'مفيش حاجة متبقية تتاخد من اللوكيشن ده',
    INVALID_QTY: 'الكمية لازم تكون أكبر من صفر',
    MORE_THAN_AVAILABLE: 'الكمية المخصصة أكبر من المتاح',
    ALREADY_CANCELLED: 'العملية دي اتلغت قبل كده',
    CANNOT_CANCEL_CANCEL: 'مينفعش تلغي عملية إلغاء',
    BATCH_NOT_FOUND: 'العملية مش موجودة',
    NAME_REQUIRED: 'اكتب اسم الزيارة',
  };
  function errMsg(e) {
    const code = String(e?.message || e?.error || e || '').trim();
    if (ERR[code]) return ERR[code];
    if (/Failed to fetch|NetworkError|network/i.test(code)) return 'مفيش اتصال بالسيرفر';
    return code || 'حصل خطأ';
  }
  function errCode(e) { return String(e?.message || '').trim(); }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
  const isAdmin = () => true; // من غير تسجيل دخول: الكل يقدر يعمل كل حاجة
  const enc = encodeURIComponent;

  function toast(msg, kind = 'info') {
    const t = document.getElementById('toast');
    t.textContent = msg; t.className = 'toast ' + kind; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 3500);
  }

  // نافذة تأكيد بسيطة. بترجع true/false
  function confirmBox(title, bodyHtml, okText = 'تأكيد', danger = false) {
    return new Promise(resolve => {
      const m = document.getElementById('modal');
      m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">
        <h3>${esc(title)}</h3><div class="sheet-body">${bodyHtml}</div>
        <div class="row gap"><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okText)}</button>
        <button class="btn ghost" data-no>إلغاء</button></div></div>`;
      m.hidden = false;
      const done = v => { m.hidden = true; m.innerHTML = ''; resolve(v); };
      m.querySelector('[data-ok]').onclick = () => done(true);
      m.querySelector('[data-no]').onclick = () => done(false);
      m.onclick = e => { if (e.target === m) done(false); };
    });
  }

  async function q(builder) {
    const { data, error } = await builder;
    if (error) throw error;
    return data;
  }
  async function rpc(name, args) {
    if (!state.online) throw new Error('Failed to fetch');
    return q(sb.rpc(name, args));
  }

  // بيجيب البيانات ويحفظ نسخة؛ لو مفيش نت يرجّع آخر نسخة محفوظة
  async function cached(key, fetcher) {
    try {
      const data = await fetcher();
      try { localStorage.setItem('c:' + key, JSON.stringify(data)); } catch (_) {}
      return { data, stale: false };
    } catch (e) {
      let raw = null;
      try { raw = localStorage.getItem('c:' + key); } catch (_) {}
      if (raw) return { data: JSON.parse(raw), stale: true };
      throw e;
    }
  }

  // لو المستخدم في نص كتابة رقم والشاشة اتحدّثت، نرجّع اللي كان كاتبه
  function snapshotInputs() {
    const s = {};
    $app.querySelectorAll('input[data-key]').forEach(i => { if (i.dataset.dirty) s[i.dataset.key] = i.value; });
    const f = document.activeElement?.dataset?.key;
    return { s, f };
  }
  function restoreInputs(snap) {
    $app.querySelectorAll('input[data-key]').forEach(i => {
      if (i.dataset.key in snap.s) { i.value = snap.s[i.dataset.key]; i.dataset.dirty = '1'; }
      if (i.dataset.key === snap.f) i.focus();
    });
  }
  $app.addEventListener('input', e => { if (e.target.dataset?.key) e.target.dataset.dirty = '1'; });

  function header(title, back) {
    return `<header class="top">
      ${back ? `<a class="back" href="${back}" aria-label="رجوع">→</a>` : '<span class="brand">◎</span>'}
      <h1>${esc(title)}</h1>
    </header>`;
  }

  // ------------------------------------------------------------------ realtime
  function ensureChannel(visitId) {
    if (state.channelVisit === visitId) return;
    if (state.channel) sb.removeChannel(state.channel);
    state.channel = null; state.channelVisit = visitId;
    if (!visitId) return;
    let t;
    const refresh = () => { clearTimeout(t); t = setTimeout(() => route(true), 300); };
    const ch = sb.channel('visit-' + visitId);
    for (const table of ['operations', 'prep_items', 'stock', 'custom_qty']) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: 'visit_id=eq.' + visitId }, refresh);
    }
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'visits', filter: 'id=eq.' + visitId }, refresh);
    ch.subscribe();
    state.channel = ch;
  }

  // ------------------------------------------------------------------ visits list
  async function renderVisits() {
    ensureChannel(null);
    const { data: visits, stale } = await cached('visits',
      () => q(sb.from('visits').select('*').order('status', { ascending: false }).order('visit_date', { ascending: false })));
    const open = visits.filter(v => v.status === 'open'), closed = visits.filter(v => v.status !== 'open');
    const card = v => `<a class="card visit" href="#/v/${v.id}">
        <div><strong>${esc(v.name)}</strong><div class="muted">${esc(v.visit_date)}</div></div>
        <span class="pill ${v.status}">${v.status === 'open' ? 'شغالة' : 'منتهية'}</span></a>`;
    $app.innerHTML = header('الزيارات') + `<section class="pad stack">
      ${stale ? '<p class="muted small">نسخة محفوظة</p>' : ''}
      ${isAdmin() ? `<form id="nv" class="card row gap wrap">
          <input name="name" placeholder="اسم الزيارة الجديدة" required>
          <input name="date" type="date" value="${new Date().toISOString().slice(0, 10)}">
          <button class="btn primary">+ زيارة جديدة</button></form>` : ''}
      <h2>شغالة</h2>${open.map(card).join('') || '<p class="muted">مفيش زيارات شغالة</p>'}
      ${closed.length ? `<h2>الأرشيف</h2>${closed.map(card).join('')}` : ''}
    </section>`;
    const nv = document.getElementById('nv');
    if (nv) nv.onsubmit = async e => {
      e.preventDefault();
      try {
        const id = await rpc('create_visit', { p_name: nv.name.value, p_date: nv.date.value || null });
        location.hash = '#/v/' + id + '/admin';
      } catch (err) { toast(errMsg(err), 'error'); }
    };
  }

  // ------------------------------------------------------------------ visit
  const TABS = [['route', 'خط السير'], ['prep', 'التحضير'], ['log', 'السجل'], ['admin', 'إدارة']];

  async function loadVisit(id) {
    return (await cached('visit:' + id, () => q(sb.from('visits').select('*').eq('id', id).single()))).data;
  }

  async function renderVisit(id, tab) {
    ensureChannel(id);
    const visit = await loadVisit(id);
    const tabs = TABS.filter(([k]) => k !== 'admin' || isAdmin());
    tab = tabs.some(([k]) => k === tab) ? tab : 'route';
    const closed = visit.status !== 'open';
    let body = '';
    if (tab === 'route') body = await routeTab(visit);
    if (tab === 'prep') body = await prepTab(visit);
    if (tab === 'log') body = await logTab(visit);
    if (tab === 'admin') body = await adminTab(visit);
    $app.innerHTML = header(visit.name, '#/') + `
      ${closed ? '<div class="banner">الزيارة منتهية — للقراءة بس</div>' : ''}
      <nav class="tabs">${tabs.map(([k, t]) => `<a href="#/v/${id}/${k}" class="${k === tab ? 'on' : ''}">${t}</a>`).join('')}</nav>
      <section class="pad stack">${body}</section>`;
    bindVisit(visit, tab);
  }

  async function routeTab(visit) {
    const [{ data: stops, stale }, { data: sum }] = await Promise.all([
      cached('route:' + visit.id, () => q(sb.from('v_route').select('*').eq('visit_id', visit.id).order('stop_no'))),
      cached('prep:' + visit.id, () => q(sb.from('v_prep_summary').select('*').eq('visit_id', visit.id))),
    ]);
    const req = sum.reduce((a, r) => a + +r.required, 0);
    const prep = sum.reduce((a, r) => a + Math.min(+r.prepared, +r.required), 0);
    const pct = req ? Math.round((prep / req) * 100) : 0;
    if (!stops.length) return `<p class="muted">لسه مفيش خطة — ${isAdmin() ? 'استورد الشيتين من تبويب «إدارة»' : 'المسؤول لسه مستوردش الشيتات'}.</p>`;
    return `${stale ? '<p class="muted small">نسخة محفوظة</p>' : ''}
      <div class="card"><div class="row between"><strong>التقدم الكلي</strong><span>${pct}%</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="muted small">${fmt(prep)} من ${fmt(req)}</div></div>
      <ol class="stops">${stops.map(s => `<li><a class="card stop ${s.done ? 'done' : ''}" href="#/v/${visit.id}/loc/${enc(s.location)}">
        <span class="num">${s.done ? '✓' : s.stop_no}</span>
        <div class="grow"><strong dir="ltr">${esc(s.location)}</strong>
          <div class="muted small">${s.items_done}/${s.items_count} صنف · متبقي ${fmt(s.to_take_total)}</div></div>
        <div class="qty">${fmt(s.planned_total)}<small>هتاخد</small></div></a></li>`).join('')}</ol>`;
  }

  async function prepTab(visit) {
    const { data: rows, stale } = await cached('prep:' + visit.id,
      () => q(sb.from('v_prep_summary').select('*').eq('visit_id', visit.id)));
    rows.sort((a, b) => a.item.localeCompare(b.item));
    const counts = {};
    rows.forEach(r => (counts[r.status] = (counts[r.status] || 0) + 1));
    const filters = [['all', 'الكل', rows.length], ...Object.entries(Excel.STATUS).map(([k, t]) => [k, t, counts[k] || 0])]
      .filter(f => f[0] === 'all' || f[2]);
    return `${stale ? '<p class="muted small">نسخة محفوظة</p>' : ''}
      <input id="search" type="search" placeholder="بحث عن صنف…" dir="ltr">
      <div class="chips">${filters.map(([k, t, n]) => `<button class="chip ${k === 'all' ? 'on' : ''}" data-f="${k}">${t} <b>${n}</b></button>`).join('')}</div>
      <div class="table" id="prep">
        <div class="tr th"><span>الصنف</span><span>مطلوب</span><span>محضّر</span><span>متبقي</span></div>
        ${rows.map(r => `<div class="tr" data-s="${r.status}" data-i="${esc(r.item.toLowerCase())}">
          <span dir="ltr" class="item">${esc(r.item)} <i class="dot ${r.status}" title="${Excel.STATUS[r.status]}"></i></span>
          <span>${fmt(r.required)}</span><span>${fmt(r.prepared)}</span>
          <span class="${+r.over ? 'warn' : ''}">${+r.over ? '+' + fmt(r.over) : fmt(r.remaining)}</span></div>`).join('')}
      </div>`;
  }

  async function logTab(visit) {
    const { data: log, stale } = await cached('log:' + visit.id,
      () => q(sb.from('v_log').select('*').eq('visit_id', visit.id).order('created_at', { ascending: false })));
    if (!log.length) return '<p class="muted">لسه مفيش عمليات.</p>';
    const open = visit.status === 'open';
    return `${stale ? '<p class="muted small">نسخة محفوظة</p>' : ''}` + log.map(b => {
      const cancelled = !!b.cancelled_by_batch, isCancel = b.kind === 'cancel';
      const canCancel = open && !isCancel && !cancelled;
      return `<div class="card log ${cancelled ? 'cancelled' : ''} ${isCancel ? 'is-cancel' : ''}">
        <div class="row between"><strong>${isCancel ? 'إلغاء عملية' : b.batch_location ? 'أخذ لوكيشن كامل ' + esc(b.batch_location) : 'أخذ'}</strong>
          <span class="muted small">${new Date(b.created_at).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}</span></div>
        <ul class="lines">${b.lines.map(l => `<li><span dir="ltr">${esc(l.item)}</span> · <span dir="ltr">${esc(l.location)}</span> · <b>${fmt(l.qty)}</b></li>`).join('')}</ul>
        ${cancelled ? `<div class="small warn">اتلغت ${new Date(b.cancelled_at).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })}</div>` : ''}
        ${canCancel ? `<button class="btn ghost small" data-cancel="${b.batch_id}">إلغاء العملية</button>` : ''}
      </div>`;
    }).join('');
  }

  async function adminTab(visit) {
    const [{ data: sum }, { data: log }] = await Promise.all([
      cached('prep:' + visit.id, () => q(sb.from('v_prep_summary').select('*').eq('visit_id', visit.id))),
      cached('log:' + visit.id, () => q(sb.from('v_log').select('*').eq('visit_id', visit.id).order('created_at', { ascending: false }))),
    ]);
    const stockCount = (await cached('stockcount:' + visit.id, async () => {
      const { count, error } = await sb.from('stock').select('*', { count: 'exact', head: true }).eq('visit_id', visit.id);
      if (error) throw error;
      return count;
    })).data;
    const locked = log.length > 0, open = visit.status === 'open';
    const c = s => sum.filter(r => r.status === s).length;
    return `
      ${open ? `<div class="card stack">
        <h3>1) شيت التحضير</h3>
        <p class="muted small">${sum.length ? `فيه ${sum.length} صنف. إعادة الاستيراد بتحدّث المطلوب ومش بتمسح أي خصم.` : 'لسه متستوردش.'}</p>
        <label class="btn file">اختار ملف Excel<input type="file" accept=".xlsx,.xls" data-import="prep" hidden></label>
      </div>
      <div class="card stack">
        <h3>2) شيت اللوكيشنات</h3>
        <p class="muted small">${stockCount ? `فيه ${stockCount} سطر.` : 'لسه متستوردش.'} ${locked ? '<b>مقفول</b> لأن الخصم بدأ.' : ''}</p>
        <label class="btn file ${locked ? 'disabled' : ''}">اختار ملف Excel<input type="file" accept=".xlsx,.xls" data-import="stock" hidden ${locked ? 'disabled' : ''}></label>
      </div>` : ''}
      <div class="card stack">
        <h3>الملخص</h3>
        <div class="stats"><div><b>${c('complete')}</b>مكتمل</div><div><b>${c('partial') + c('pending')}</b>ناقص</div>
          <div><b>${c('over')}</b>زيادة</div><div><b>${c('removed')}</b>اتشال</div></div>
        <button class="btn" data-export>تحميل تقرير Excel</button>
        ${open ? '<button class="btn danger" data-close>إنهاء الزيارة</button>' : ''}
      </div>`;
  }

  function bindVisit(visit, tab) {
    if (tab === 'prep') {
      const search = document.getElementById('search');
      let f = 'all';
      const apply = () => {
        const s = search.value.trim().toLowerCase().replace(/\s+/g, '');
        document.querySelectorAll('#prep .tr[data-s]').forEach(r => {
          r.hidden = !((f === 'all' || r.dataset.s === f) && r.dataset.i.replace(/\s+/g, '').includes(s));
        });
      };
      search.oninput = apply;
      document.querySelectorAll('.chip').forEach(b => (b.onclick = () => {
        f = b.dataset.f; document.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); apply();
      }));
    }

    $app.querySelectorAll('[data-cancel]').forEach(b => (b.onclick = async () => {
      if (!(await confirmBox('إلغاء العملية؟', '<p>الكميات هترجع للمتبقي، والعملية هتفضل ظاهرة في السجل إنها اتلغت.</p>', 'إلغاء العملية', true))) return;
      try { await rpc('cancel_batch', { p_batch: b.dataset.cancel }); toast('اتلغت العملية', 'ok'); route(true); }
      catch (e) { toast(errMsg(e), 'error'); }
    }));

    $app.querySelectorAll('[data-import]').forEach(inp => (inp.onchange = async () => {
      const file = inp.files[0]; inp.value = '';
      if (!file) return;
      let rows;
      try { rows = Excel.firstSheetRows(await file.arrayBuffer()); }
      catch (_) { return toast('الملف مش Excel مفهوم', 'error'); }
      try {
        if (inp.dataset.import === 'stock') await importStock(visit, rows);
        else await importPrep(visit, rows);
      } catch (e) { toast(errMsg(e), 'error'); }
    }));

    const ex = $app.querySelector('[data-export]');
    if (ex) ex.onclick = async () => {
      try {
        const [summary, log] = await Promise.all([
          q(sb.from('v_prep_summary').select('*').eq('visit_id', visit.id).order('item')),
          q(sb.from('v_log').select('*').eq('visit_id', visit.id).order('created_at')),
        ]);
        Excel.exportVisit(visit, summary, log);
      } catch (e) { toast(errMsg(e), 'error'); }
    };

    const cl = $app.querySelector('[data-close]');
    if (cl) cl.onclick = async () => {
      const sum = await q(sb.from('v_prep_summary').select('*').eq('visit_id', visit.id));
      const short = sum.filter(r => r.status === 'pending' || r.status === 'partial');
      const over = sum.filter(r => r.status === 'over');
      const body = `<p>${sum.filter(r => r.status === 'complete').length} صنف مكتمل.</p>
        ${short.length ? `<p class="warn">${short.length} صنف ناقص:</p><ul class="lines">${short.slice(0, 12).map(r => `<li dir="ltr">${esc(r.item)} — ${fmt(r.remaining)}</li>`).join('')}</ul>` : ''}
        ${over.length ? `<p class="warn">${over.length} صنف زيادة.</p>` : ''}
        <p>بعد الإنهاء محدش هيقدر يخصم أو يلغي.</p>`;
      if (!(await confirmBox('إنهاء الزيارة؟', body, 'إنهاء الزيارة', true))) return;
      try { await rpc('close_visit', { p_visit: visit.id }); toast('الزيارة اتقفلت', 'ok'); route(true); }
      catch (e) { toast(errMsg(e), 'error'); }
    };
  }

  async function importStock(visit, rows) {
    const parsed = Excel.parseStock(rows);
    if (!parsed.length) return toast('مفيش سطور مفهومة (A كود، B لوكيشن، C كمية)', 'error');
    const locs = new Set(parsed.map(r => r.location.toUpperCase())).size;
    if (!(await confirmBox('استيراد شيت اللوكيشنات', `<p>${parsed.length} سطر في ${locs} لوكيشن.</p><p>هيستبدل أي بيانات لوكيشنات قديمة في الزيارة دي (والكميات المخصصة).</p>`, 'استيراد'))) return;
    const r = await rpc('import_stock', { p_visit: visit.id, p_rows: parsed });
    toast(`اتستورد: ${r.items} صنف في ${r.locations} لوكيشن`, 'ok');
    route(true);
  }

  async function importPrep(visit, rows) {
    const parsed = Excel.parsePrep(rows);
    if (!parsed.length) return toast('مفيش أصناف مفهومة في الشيت', 'error');
    const p = await rpc('import_prep', { p_visit: visit.id, p_rows: parsed, p_apply: false });
    const list = (arr, f) => arr.length ? `<ul class="lines">${arr.slice(0, 15).map(x => `<li dir="ltr">${f(x)}</li>`).join('')}${arr.length > 15 ? `<li>… و${arr.length - 15} كمان</li>` : ''}</ul>` : '';
    const body = `<p>${p.total} صنف في الشيت.</p>
      ${p.added.length ? `<p><b>${p.added.length}</b> صنف جديد</p>` : ''}
      ${p.changed.length ? `<p><b>${p.changed.length}</b> صنف المطلوب بتاعه هيتغير</p>${list(p.changed, x => `${esc(x.item)}: ${fmt(x.from)} ← ${fmt(x.to)}`)}` : ''}
      ${p.removed.length ? `<p class="warn"><b>${p.removed.length}</b> صنف مش في الشيت الجديد (اللي اتخصم منه هيفضل بعلامة «اتشال»)</p>${list(p.removed, x => esc(x.item))}` : ''}
      ${p.over.length ? `<p class="warn"><b>${p.over.length}</b> صنف هيبقى زيادة عن المطلوب</p>${list(p.over, x => `${esc(x.item)}: محضّر ${fmt(x.prepared)} / مطلوب ${fmt(x.required)}`)}` : ''}`;
    if (!(await confirmBox('استيراد شيت التحضير', body, 'تأكيد الاستيراد'))) return;
    await rpc('import_prep', { p_visit: visit.id, p_rows: parsed, p_apply: true });
    toast('اتستورد شيت التحضير', 'ok');
    route(true);
  }

  // ------------------------------------------------------------------ location
  async function renderLocation(id, loc) {
    ensureChannel(id);
    const visit = await loadVisit(id);
    const [{ data: plan, stale }, { data: sum }] = await Promise.all([
      cached(`plan:${id}:${loc}`, () => q(sb.from('v_plan').select('*').eq('visit_id', id).eq('location', loc))),
      cached('prep:' + id, () => q(sb.from('v_prep_summary').select('*').eq('visit_id', id))),
    ]);
    const byItem = Object.fromEntries(sum.map(r => [r.item, r]));
    const open = visit.status === 'open', canAct = open && state.online;
    const rows = plan.filter(r => isAdmin() || +r.planned > 0 || +r.taken > 0)
      .sort((a, b) => (a.done - b.done) || (+b.planned - +a.planned) || a.item.localeCompare(b.item));
    const toTakeTotal = plan.reduce((a, r) => a + +r.to_take, 0);

    $app.innerHTML = header('لوكيشن ' + loc, `#/v/${id}/route`) + `<section class="pad stack">
      ${stale ? '<p class="muted small">نسخة محفوظة</p>' : ''}
      ${open ? `<button class="btn primary big" data-takeall ${canAct && toTakeTotal > 0 ? '' : 'disabled'}>
        تم أخذ اللوكيشن كله <small>(${fmt(toTakeTotal)})</small></button>` : ''}
      ${rows.map(r => {
        const s = byItem[r.item] || {};
        return `<div class="card item ${r.done ? 'done' : ''}">
          <div class="row between"><strong dir="ltr">${esc(r.item)}</strong>
            ${r.done ? '<span class="pill ok">✓ اتاخد</span>' : ''}${r.custom_qty !== null ? '<span class="pill">مخصص</span>' : ''}</div>
          <div class="grid4">
            <div><small>المتاح</small>${fmt(r.available)}</div>
            <div class="hl"><small>هتاخد</small>${fmt(r.planned)}</div>
            <div><small>اتاخد</small>${fmt(r.taken)}</div>
            <div><small>هتسيب</small>${fmt(r.leave_behind)}</div>
          </div>
          <div class="muted small">الصنف كله: مطلوب ${fmt(s.required)} · محضّر ${fmt(s.prepared)} · ${+s.over ? `<span class="warn">زيادة ${fmt(s.over)}</span>` : `متبقي ${fmt(s.remaining)}`}</div>
          ${open ? `<div class="row gap take">
            <input type="number" inputmode="decimal" min="0" step="any" data-key="q:${esc(r.item)}" value="${+r.to_take || ''}" placeholder="الكمية" ${canAct ? '' : 'disabled'}>
            <button class="btn primary" data-take="${esc(r.item)}" ${canAct ? '' : 'disabled'}>تم الأخذ</button></div>` : ''}
          ${open && isAdmin() ? `<details class="custom"><summary>تخصيص الكمية${r.custom_qty !== null ? ` (${fmt(r.custom_qty)})` : ''}</summary>
            <div class="row gap"><input type="number" inputmode="decimal" min="0" step="any" data-key="c:${esc(r.item)}" value="${r.custom_qty ?? ''}" placeholder="كمية مخصصة">
            <button class="btn" data-custom="${esc(r.item)}">حفظ</button>
            ${r.custom_qty !== null ? `<button class="btn ghost" data-uncustom="${esc(r.item)}">تلقائي</button>` : ''}</div></details>` : ''}
        </div>`;
      }).join('') || '<p class="muted">مفيش أصناف هتتاخد من اللوكيشن ده.</p>'}
    </section>`;

    const take = async (fn, args, label) => {
      try { await rpc(fn, args); }
      catch (e) {
        if (errCode(e) !== 'OVER_REQUIRED') throw e;
        let over = [];
        try { over = JSON.parse(e.details || '[]'); } catch (_) {}
        const body = `<p>الكمية دي هتعدّي المطلوب:</p><ul class="lines">${over.map(o =>
          `<li dir="ltr">${esc(o.item)}: مطلوب ${fmt(o.required)} · محضّر ${fmt(o.prepared)} · هتاخد ${fmt(o.qty)}</li>`).join('')}</ul><p>متأكد؟</p>`;
        if (!(await confirmBox('زيادة عن المطلوب', body, 'أيوه، خصم', true))) return false;
        await rpc(fn, { ...args, p_allow_over: true });
      }
      toast(label, 'ok');
      return true;
    };

    $app.querySelectorAll('[data-take]').forEach(b => (b.onclick = async () => {
      const item = b.dataset.take;
      const inp = $app.querySelector(`input[data-key="q:${CSS.escape(item)}"]`);
      const qty = Number(inp.value);
      if (!(qty > 0)) return toast(ERR.INVALID_QTY, 'error');
      b.disabled = true;
      try { if (await take('take_item', { p_visit: id, p_item: item, p_location: loc, p_qty: qty }, `اتخصم ${fmt(qty)} من ${item}`)) { delete inp.dataset.dirty; route(true); } }
      catch (e) { toast(errMsg(e), 'error'); }
      b.disabled = false;
    }));

    const all = $app.querySelector('[data-takeall]');
    if (all) all.onclick = async () => {
      const items = plan.filter(r => +r.to_take > 0);
      const body = `<ul class="lines">${items.map(r => `<li dir="ltr">${esc(r.item)} — ${fmt(r.to_take)}</li>`).join('')}</ul>`;
      if (!(await confirmBox(`أخذ كل اللي متبقي من ${loc}؟`, body, 'تم الأخذ'))) return;
      all.disabled = true;
      try { if (await take('take_location', { p_visit: id, p_location: loc }, 'اتخصم اللوكيشن كله')) route(true); }
      catch (e) { toast(errMsg(e), 'error'); }
      all.disabled = false;
    };

    const setCustom = async (item, qty) => {
      try { await rpc('set_custom_qty', { p_visit: id, p_item: item, p_location: loc, p_qty: qty }); toast('اتحفظ', 'ok'); route(true); }
      catch (e) { toast(errMsg(e), 'error'); }
    };
    $app.querySelectorAll('[data-custom]').forEach(b => (b.onclick = () => {
      const v = $app.querySelector(`input[data-key="c:${CSS.escape(b.dataset.custom)}"]`).value;
      if (v === '' || Number(v) < 0) return toast(ERR.INVALID_QTY, 'error');
      setCustom(b.dataset.custom, Number(v));
    }));
    $app.querySelectorAll('[data-uncustom]').forEach(b => (b.onclick = () => setCustom(b.dataset.uncustom, null)));
  }

  // ------------------------------------------------------------------ router
  let routing = false, again = false;
  async function route(keepInputs) {
    if (routing) { again = true; return; }
    routing = true;
    const snap = keepInputs ? snapshotInputs() : null;
    const y = window.scrollY;
    try {
      const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
      if (parts[0] === 'v' && parts[1] && parts[2] === 'loc' && parts[3]) await renderLocation(parts[1], parts[3]);
      else if (parts[0] === 'v' && parts[1]) await renderVisit(parts[1], parts[2]);
      else await renderVisits();
      if (snap) { restoreInputs(snap); window.scrollTo(0, y); }
    } catch (e) {
      $app.innerHTML = header('خطأ', '#/') + `<section class="pad"><p class="error">${esc(errMsg(e))}</p>
        <button class="btn" onclick="location.reload()">إعادة المحاولة</button></section>`;
    } finally {
      routing = false;
      if (again) { again = false; route(true); }
    }
  }

  function setOnline(v) {
    state.online = v;
    document.getElementById('offline').hidden = v;
    route(true);
  }
  window.addEventListener('online', () => setOnline(true));
  window.addEventListener('offline', () => setOnline(false));
  document.getElementById('offline').hidden = state.online;

  window.addEventListener('hashchange', () => route(false));
  route(false);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
