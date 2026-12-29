// v239·v243: 컴퓨터 바탕화면 위젯 (휴대폰 위젯 앱과 같은 서버 API 사용: /api/widget/cal·today, /api/advcheck, /api/todo/check)
(() => {
  const $ = id => document.getElementById(id);
  const SITES = ['전체', '세원', '대한전선', '삼우1공장', '삼우2공장', '충주', '석문'];
  const SHORT = { 전체: '전체 회사', 대한전선: '대한전선' };
  const LS = localStorage;
  const st = { off: 0, site: LS.getItem('pcw_site') || '전체', cal: null, calFrom: '', today: null, err: '', busy: false };
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const ymd = d => d.toISOString().slice(0, 10);
  const addD = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
  const won = n => Number(n || 0).toLocaleString('ko-KR') + '원';
  const hm = iso => { if (!iso) return ''; const d = new Date(Date.parse(iso) + 9 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
  const toast = t => { const e = $('toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => e.style.display = 'none', 1800); };
  const COLOR = k => k === '연차' ? '#16a34a' : k.includes('반차') ? '#f59e0b' : k === '결근' ? '#ef4444' : k === '입사' ? '#7c3aed' : k === '퇴사' ? '#64748b' : (k === '특근' || k === '조출' || k === '잔업') ? '#0ea5e9' : k === '기타' ? '#475569' : '#2563eb';
  const RANK = k => k === '기타' ? 0 : k === '퇴사' ? 1 : k === '입사' ? 2 : (k === '연차' || k.includes('반차')) ? 3 : (k === '특근' || k === '조출' || k === '잔업') ? 4 : 5;

  // ---- 로그인 (ERP와 같은 이름+4자리, 열쇠는 이 컴퓨터에만) ----
  async function call(path, body, token) {
    const r = await fetch(path, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {}), body: JSON.stringify(body || {}) });
    const o = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(o.message || o.error || ('서버 오류 ' + r.status)); e.code = r.status; throw e; }
    return o;
  }
  async function authed(path, body) {
    const a = LS.getItem('pcw_access');
    try { if (a) return await call(path, body, a); } catch (e) { if (e.code !== 401) throw e; }
    const rt = LS.getItem('pcw_refresh'); if (!rt) { showLogin(); throw new Error('로그인이 필요해요'); }
    let t; try { t = await call('/api/refresh', { refresh_token: rt }); } catch (e) { if (e.code === 401) { logout(); throw new Error('다시 로그인해 주세요'); } throw e; }
    LS.setItem('pcw_access', t.access_token); LS.setItem('pcw_refresh', t.refresh_token);
    return call(path, body, t.access_token);
  }
  function showLogin() { $('main').style.display = 'none'; $('login').style.display = 'flex'; $('ln').focus(); }
  function logout() { ['pcw_access', 'pcw_refresh', 'pcw_name'].forEach(k => LS.removeItem(k)); showLogin(); }
  $('lf').onsubmit = async ev => {
    ev.preventDefault(); $('lm').textContent = '';
    try { const o = await call('/api/login', { name: $('ln').value.trim(), pin: $('lp').value.trim() });
      LS.setItem('pcw_access', o.access_token); LS.setItem('pcw_refresh', o.refresh_token); LS.setItem('pcw_name', o.name || '');
      $('login').style.display = 'none'; $('main').style.display = 'flex'; load(); }
    catch (e) { $('lm').textContent = e.message; }
  };
  $('menu').onclick = e => { e.stopPropagation(); const d = $('dd'); d.style.display = d.style.display === 'block' ? 'none' : 'block'; };
  document.addEventListener('click', () => { $('dd').style.display = 'none'; });
  $('ddout').onclick = () => { if (confirm('로그아웃할까요?')) logout(); };

  // ---- 달력 ----
  function range() {
    const t = kst(); const [y, m] = t.split('-').map(Number);
    const f = new Date(Date.UTC(y, m - 1 + st.off, 1));
    const first = ymd(f), start = addD(first, -f.getUTCDay());
    return { first, start, end: addD(start, 41), mon: f.getUTCMonth() + 1, year: f.getUTCFullYear() };
  }
  function drawCal() {
    const R = range(), today = kst(), thisYear = +today.slice(0, 4);
    $('title').textContent = `${R.year !== thisYear ? R.year + '년 ' : ''}${R.mon}월 공유달력`;
    const by = {};
    const site = st.cal?.locked ? st.cal.site : st.site;
    if (st.cal && st.calFrom === R.start) for (const e of st.cal.ev || []) {
      if (site !== '전체' && e.s && e.s !== '전체' && e.s !== site) continue;
      (by[e.d] = by[e.d] || []).push(e);
    }
    Object.values(by).forEach(l => l.sort((a, b) => RANK(a.k || '') - RANK(b.k || '')));
    let rows = 0; for (let r = 0; r < 6; r++) { let any = false; for (let c = 0; c < 7; c++) if (+addD(R.start, r * 7 + c).slice(5, 7) === R.mon) any = true; if (any) rows++; }
    let h = '';
    for (let r = 0; r < rows; r++) {
      h += '<div class="row">';
      for (let c = 0; c < 7; c++) {
        const d = addD(R.start, r * 7 + c), out = +d.slice(5, 7) !== R.mon;
        const cls = ['cell', out ? 'o' : c === 0 ? 'sun' : c === 6 ? 'sat' : '', d === today ? 'today' : ''].join(' ');
        h += `<div class="${cls}" data-d="${d}"><div class="n">${+d.slice(8)}</div>` +
          (by[d] || []).map(e => `<div class="e${d < today ? ' past' : ''}" style="background:${COLOR(e.k || '')}" title="${esc(e.t)}">${esc(e.t)}</div>`).join('') + '</div>';
      }
      h += '</div>';
    }
    $('grid').innerHTML = h;
    // 칸에 안 들어가는 일정은 +N
    requestAnimationFrame(() => document.querySelectorAll('.cell').forEach(cell => {
      const es = [...cell.querySelectorAll('.e')]; if (!es.length) return;
      const bottom = cell.getBoundingClientRect().bottom - 2;
      if (es[es.length - 1].getBoundingClientRect().bottom <= bottom) return;
      let k = es.length; while (k > 0 && es[k - 1].getBoundingClientRect().bottom > bottom - 14) k--;
      k = Math.max(1, k); es.slice(k).forEach(x => x.remove());
      const m = document.createElement('div'); m.className = 'more'; m.textContent = '+' + (es.length - k); cell.appendChild(m);
    }));
  }
  $('grid').onclick = e => { if (e.target.closest('.cell')) window.open('/?tab=%EB%8B%AC%EB%A0%A5', '_blank'); };

  // ---- 오늘 가불·체크리스트 ----
  function drawList() {
    const o = st.today; const L = [];
    const hide = !!(o && o.noAdv); // v270: 대한전선 계정은 가불·체크리스트 칸 없이 달력만
    document.querySelector('.side').style.display = hide ? 'none' : ''; document.querySelector('.cal').style.borderRight = hide ? '0' : '';
    if (hide) { clearTimeout(drawList.t); drawList.t = setTimeout(drawCal, 50); return; }
    if (o) {
      const t = o.today || kst(), dd = new Date(t + 'T00:00:00Z');
      L.push(`<div class="sec gb" data-open-gb title="ERP 가불 화면 열기">💰 오늘 가불 ${+t.slice(5, 7)}/${+t.slice(8)}(${'일월화수목금토'[dd.getUTCDay()]}) <span class="go">가불 화면 ›</span></div>`);
      const adv = o.adv || [];
      if (!adv.length) L.push('<div class="empty">오늘 가불 없음</div>');
      if (adv.length >= 2) { const left = adv.filter(a => !a.at).length;
        L.push(`<div class="it${left ? '' : ' on'}" data-k="advall"><span class="bx">${left ? '' : '✓'}</span><span class="m"><div class="nm">전체 완료</div><div class="sub">${left ? `${adv.length}건 중 ${left}건 확인 전 · 누르면 모두 ✓` : `✓ ${adv.length}건 모두 확인함`}</div></span></div>`); }
      for (const a of adv) {
        const late = a.d < t && !a.at, ym = a.ym ? (+a.ym.slice(5, 7)) + '월 공제' : '';
        const sub = a.at ? `✓ ${esc(a.by || '')} ${hm(a.at)}` : [late ? `${+a.d.slice(5, 7)}/${+a.d.slice(8)} 지난 것` : '', esc(a.co), ym, '확인 전'].filter(Boolean).join(' · ');
        const acct = (a.acct || '').trim();
        L.push(`<div class="it${a.at ? ' on' : ''}${late ? ' late' : ''}" data-k="adv" data-id="${esc(a.id)}"><span class="bx">${a.at ? '✓' : ''}</span><span class="m"><div class="nm">${esc(a.nm)}</div><div class="sub">${sub}</div>` +
          (acct ? `<div class="acct"><span>${esc([a.bank, acct, a.acm].filter(x => x && String(x).trim()).join(' '))}</span><button class="cp" data-acct="${esc(acct)}" data-nm="${esc(a.nm)}">복사</button></div>` : '') +
          `</span><span class="amt">${won(a.a)}</span></div>`);
      }
      const todo = o.todo || [];
      L.push('<div class="sec">📝 체크리스트</div>'); // v243: 비어 있어도 제목 (아래 칸에서 추가)
      if (!todo.length && !o.todoErr) L.push('<div class="empty">아래 칸에 적으면 모두에게 보여요</div>');
      if (o.todoErr) L.push(`<div class="empty">체크리스트 준비 전 (${esc(o.todoErr)})</div>`);
      const canDel = x => o.mgr || (x.made && x.made === o.me); // v243: 관리자는 모두, 아니면 내가 적은 것만
      for (const x of todo) L.push(`<div class="it${x.at ? ' on' : ''}" data-k="todo" data-id="${x.id}"><span class="bx">${x.at ? '✓' : ''}</span><span class="m"><div class="nm">${esc(x.text)}</div><div class="sub">${x.at ? `✓ ${esc(x.by || '')} ${hm(x.at)}` : '확인 전' + (x.made ? ' · 적은 사람 ' + esc(x.made) : '')}</div></span>${canDel(x) ? `<button class="del" data-del="${x.id}" title="지우기">×</button>` : ''}</div>`);
    }
    $('list').innerHTML = L.join('');
    const f = $('foot'); f.className = 'foot' + (st.err ? ' err' : '');
    f.textContent = st.err ? '⚠ ' + st.err : `${LS.getItem('pcw_name') || ''} · ${st.at ? hm(st.at).split(' ')[1] + ' 받아 옴' : ''}`;
  }
  $('list').onclick = async e => {
    const cp = e.target.closest('.cp');
    if (cp) { e.stopPropagation(); try { await navigator.clipboard.writeText(cp.dataset.acct); } catch { const t = document.createElement('textarea'); t.value = cp.dataset.acct; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); } toast(`${cp.dataset.nm} 계좌번호 복사됨`); return; }
    if (e.target.closest('[data-open-gb]')) { window.open('/?tab=%EA%B0%80%EB%B6%88', '_blank'); return; } // v266: 가불 제목 → ERP 가불 화면
    const del = e.target.closest('.del');
    if (del) { e.stopPropagation(); const x = (st.today?.todo || []).find(t => String(t.id) === del.dataset.del); if (!x || !confirm(`「${x.text}」 지울까요?`)) return;
      st.today.todo = st.today.todo.filter(t => t !== x); drawList();
      try { await authed('/api/todo/del', { id: x.id }); toast('지웠어요'); } catch (err) { toast('지우지 못함: ' + err.message); } loadToday(); return; }
    const it = e.target.closest('.it[data-k]'); if (!it || !st.today) return;
    const k = it.dataset.k, id = it.dataset.id, now = new Date().toISOString(), me = LS.getItem('pcw_name') || '';
    try {
      if (k === 'advall') {
        const adv = st.today.adv || [], on = adv.some(a => !a.at), ids = (on ? adv.filter(a => !a.at) : adv).map(a => a.id);
        ids.forEach(i => { const a = adv.find(x => x.id === i); a.at = on ? now : null; a.by = on ? me : null; }); drawList();
        await authed('/api/advcheck/setmany', { ids, on });
      } else if (k === 'adv') {
        const a = (st.today.adv || []).find(x => String(x.id) === id); if (!a) return; const on = !a.at;
        a.at = on ? now : null; a.by = on ? me : null; drawList();
        await authed('/api/advcheck/set', { id, on });
      } else if (k === 'todo') {
        const x = (st.today.todo || []).find(t => String(t.id) === id); if (!x) return; const on = !x.at;
        x.at = on ? now : null; x.by = on ? me : null; drawList();
        await authed('/api/todo/check', { id: +id, on });
      }
      loadToday();
    } catch (err) { toast('저장 못 함: ' + err.message); loadToday(); }
  };

  // v243: 위젯에서 체크리스트 추가 (ERP 가불 탭 체크리스트와 같은 목록, 모두 공유)
  $('ta').onsubmit = async ev => {
    ev.preventDefault(); const i = $('tt'), v = i.value.trim(); if (!v) return;
    i.disabled = true;
    try { await authed('/api/todo/add', { text: v }); i.value = ''; toast('체크리스트에 추가했어요'); await loadToday(); const l = $('list'); l.scrollTop = l.scrollHeight; }
    catch (e) { toast('추가 못 함: ' + e.message); }
    i.disabled = false; i.focus();
  };

  // ---- 받기 ----
  async function loadToday() { try { st.today = await authed('/api/widget/today', {}); st.at = new Date().toISOString(); st.err = ''; } catch (e) { st.err = e.message; } drawList(); }
  async function loadCal() {
    const R = range(); drawCal();
    try { const o = await authed('/api/widget/cal', { from: R.start, to: R.end, site: '전체' });
      if (range().start !== R.start) return; st.cal = o; st.calFrom = R.start; st.err = '';
      if (o.locked) { $('site').innerHTML = `<option>${esc(o.site)}</option>`; $('site').disabled = true; }
    } catch (e) { st.err = e.message; }
    drawCal(); drawList();
  }
  async function load() {
    if (st.busy) return; st.busy = true; $('ref').textContent = '…';
    await Promise.all([loadCal(), loadToday()]);
    st.busy = false; $('ref').textContent = '⟳';
  }
  $('site').innerHTML = SITES.map(s => `<option value="${s}"${s === st.site ? ' selected' : ''}>${SHORT[s] || s}</option>`).join('');
  $('site').onchange = () => { st.site = $('site').value; LS.setItem('pcw_site', st.site); drawCal(); };
  $('prev').onclick = () => { st.off--; st.cal = null; loadCal(); };
  $('next').onclick = () => { st.off++; st.cal = null; loadCal(); };
  $('title').onclick = () => { st.off = 0; st.cal = null; loadCal(); };
  $('ref').onclick = load;
  window.addEventListener('resize', () => { clearTimeout(drawCal.t); drawCal.t = setTimeout(drawCal, 150); });
  window.addEventListener('focus', () => { if (Date.parse(st.at || 0) < Date.now() - 60e3) load(); });
  setInterval(load, 5 * 60e3); // 5분마다
  let lastDay = kst(); setInterval(() => { if (kst() !== lastDay) { lastDay = kst(); st.off = 0; load(); } }, 60e3); // 날짜 바뀌면 오늘로

  if (LS.getItem('pcw_refresh')) { $('main').style.display = 'flex'; load(); } else showLogin();
})();
