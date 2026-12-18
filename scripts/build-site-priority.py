#!/usr/bin/env python3
"""Build MoneyTracker: load only today at startup; history is on-demand."""
from __future__ import annotations
import re, shutil
from pathlib import Path
from startup_assets import prepare_startup_shell
from firebase_assets import prepare_firebase_assets, use_local_firebase
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "_site"

def extract_blocks(text: str, pattern: str):
    return list(re.finditer(pattern, text, flags=re.I | re.S))

def patch_startup(body: str) -> str:
    old = '''        setTimeout(() => {
          window.dispatchEvent(new Event("fbReady"));
          // Загружаем адреса из Firebase сразу после авторизации
          if (window.loadCustomAddressesFromFirebase) window.loadCustomAddressesFromFirebase();
        }, 50);'''
    new = '''        // Auth остаётся первым барьером безопасности: все данные запрашиваются только после UID.
        // Не блокируем старт вторичным справочником адресов — он загружается только при открытии нужного раздела.
        window.dispatchEvent(new Event("fbReady"));'''
    if old in body:
        body = body.replace(old, new, 1)
    return body

def patch_priority_loading(body: str) -> str:
    markers = (
        '    const stopTransactionsListener = fbMethods.onSnapshot(fbMethods.query(txRef, fbMethods.orderBy("date","desc")), {includeMetadataChanges:true}, (snap) => {',
        '    fbMethods.onSnapshot(fbMethods.query(txRef, fbMethods.orderBy("date","desc")), {includeMetadataChanges:true}, (snap) => {'
    )
    start = next((body.find(marker) for marker in markers if body.find(marker) != -1), -1)
    if start == -1:
        return body
    end_marker = '    document.getElementById("txForm").onsubmit ='
    end = body.find(end_marker, start)
    if end == -1:
        raise ValueError("Transaction listener end was not found; priority loading was not applied")
    replacement = r'''    // PRIORITY DATA: startup loads TODAY only. History is requested by the filter.
    const todayForPriority = getToday();
    const startupLocalTx = [...(startupCachedTx || allTx || [])];
    let todayTx = startupLocalTx.filter(tx => tx.date === todayForPriority);
    let activeRangeRequest = 0;
    let todayRevision = 0;
    const currentRangeCache = new Map();
    let todaySignature;
    const cacheKey = (from, to) => `${from || ''}:${to || ''}`;
    const getTodayRows = () => {
      const merged = new Map(todayTx.map(tx => [tx.id, tx]));
      pendingTx.filter(p => p.date === todayForPriority).forEach(tx => merged.set(tx.id, tx));
      return [...merged.values()].sort((a,b) => Number(b.createdAt||0)-Number(a.createdAt||0));
    };
    const loadDateRange = async (from, to, useCache = true, confirmLedger = false) => {
      const todayOnly = from === todayForPriority && to === from;
      const revision = todayRevision;
      const ledgerRevision = window._mtLedgerRevision || 0;
      const key = cacheKey(from, to), request = ++activeRangeRequest;
      const pendingForRange = () => pendingTx.filter(tx => tx.date >= from && (!to || tx.date <= to));
      const present = (rows, pending) => {
        window._mtPeriodIncomplete = pending;
        const visible = new Map(rows.map(tx => [tx.id, tx]));
        pendingForRange().forEach(tx => visible.set(tx.id, tx));
        allTx = [...visible.values()]; window.allTx = allTx;
      };
      const cached = currentRangeCache.get(key);
      if (useCache && cached && Date.now() - cached.loadedAt < 15000) {
        present(cached.rows, false); showTxSync(); debouncedRender(); return;
      }
      const cachedRange = cached?.rows || startupLocalTx.filter(tx => tx.date >= from && (!to || tx.date <= to) && !tx._pending);
      const isCurrent = () => request === activeRangeRequest && window.fbUser?.uid === uid && (!todayOnly || revision === todayRevision);
      present(todayOnly ? getTodayRows() : cachedRange, true);
      debouncedRender();
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        showTxSync('Нет интернета. Показаны сохранённые записи; итоги недоступны. Когда сеть появится, выберите период ещё раз.');
        return;
      }
      const constraints = [fbMethods.where("date", ">=", from)];
      if (to) constraints.push(fbMethods.where("date", "<=", to));
      constraints.push(fbMethods.orderBy("date", "desc"));
      window.mtStartupProfiler?.stamp('HISTORY_QUERY_START', `${from}..${to||''}`);
      const merged = new Map();
      let cursor;
      try {
        do {
          showTxSync(todayOnly ? 'Запрашиваю записи за сегодня…' : 'Загружаю историю… Получено записей: ' + merged.size);
          const page = cursor ? [fbMethods.startAfter(cursor)] : [];
          const query = fbMethods.query(txRef, ...constraints, ...page, fbMethods.limit(250));
          const snap = await boundedFirestoreRead(fbMethods.getDocsFromServer(query));
          if (!isCurrent()) return;
          snap.forEach(d => merged.set(d.id, {...d.data(), id:d.id}));
          if (snap.size < 250) break;
          cursor = snap.docs[snap.size - 1];
        } while (cursor);
      } catch (error) {
        if (isCurrent()) {
          // Confirmed rows already fetched remain usable, but not a final total.
          if (merged.size) present([...merged.values()], true);
          showTxSync('История загружена не полностью. Нажмите на этот период ещё раз, чтобы повторить.');
          debouncedRender();
        }
        return;
      }
      window.mtStartupProfiler?.stamp('HISTORY_QUERY_END');
      if (!isCurrent()) return;
      const rows = [...merged.values()];
      if (confirmLedger && from === '0000-01-01' && to === '9999-12-31' &&
          ledgerRevision === (window._mtLedgerRevision || 0)) {
        window._mtAccountLedger = {uid, rows: rows.map(tx => ({...tx})), loadedAt: Date.now()};
      }
      present(rows, false);
      showTxSync();
      if (todayOnly) {
        todayTx = rows;
        window._mtTodayConfirmed = true;
        window._fbDataArrived = true;
        cacheTxToLocal(allTx, [todayForPriority]);
      }
      if (currentRangeCache.size >= 4) currentRangeCache.clear();
      currentRangeCache.set(key, {rows, loadedAt: Date.now()});
    };
    window.refreshTransactions = () => {
      if (document.getElementById('btn-today')?.classList.contains('active'))
        return loadDateRange(todayForPriority, todayForPriority, false).then(() => { if (window.fbUser?.uid === uid) render(); });
      const from = document.getElementById('fromDate').value || '0000-01-01';
      const to = document.getElementById('toDate').value || '9999-12-31';
      return loadDateRange(from, to, false, document.getElementById('btn-all')?.classList.contains('active')).then(() => {
        if (window.fbUser?.uid === uid) render();
      });
    };
    window.onCustomDate = () => { _txRenderLimit = 60; window.refreshTransactions(); };
    const invalidateRanges = () => currentRangeCache.clear();
    window.addEventListener?.('moneytracker-records-changed', invalidateRanges);
    appCleanupHandlers.push(() => {
      activeRangeRequest++;
      delete window.refreshTransactions;
      delete window._mtPeriodIncomplete;
      if (window._mtAccountLedger?.uid === uid) delete window._mtAccountLedger;
      window.removeEventListener?.('moneytracker-records-changed', invalidateRanges);
    });
    const todayQuery = fbMethods.query(txRef, fbMethods.where("date", "==", todayForPriority), fbMethods.orderBy("date", "desc"));
    window.mtStartupProfiler?.stamp('TODAY_QUERY_START', todayForPriority);
    const todayNotice = setTimeout(() => {
      if (document.getElementById('btn-today')?.classList.contains('active') && !window._mtTodayConfirmed)
        window.refreshTransactions?.();
    }, 8000);
    const stopTransactionsListener = fbMethods.onSnapshot(todayQuery, {includeMetadataChanges:true}, (snap) => {
      if (window.fbUser?.uid !== uid || snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) return;
      const freshToday=[]; snap.forEach(d=>freshToday.push({id:d.id,...d.data()}));
      todayRevision++;
      todayTx = freshToday;
      const todayRows = getTodayRows();
      cacheTxToLocal(todayRows, [todayForPriority]);
      const signature = JSON.stringify(freshToday);
      const ledger = window._mtAccountLedger;
      if (ledger?.uid === uid && !ledger.stale) {
        const sameDay = ledger.rows.filter(tx => tx.date === todayForPriority);
        // Compare accounting data only; listener and paged query can order rows differently.
        const totals = rows => JSON.stringify(calculateAccountLedger([], rows).sort(([a], [b]) => a.localeCompare(b)));
        if (totals(sameDay) !== totals(freshToday)) invalidateAccountLedger();
      }
      if (signature !== todaySignature) {
        todaySignature = signature;
        for (const key of currentRangeCache.keys()) {
          const [from, to] = key.split(':');
          if (from <= todayForPriority && (!to || to >= todayForPriority)) currentRangeCache.delete(key);
        }
      }
      window._mtTodayConfirmed = true;
      window._fbDataArrived = true;
      window.mtStartupProfiler?.stamp('TODAY_SNAPSHOT_RECEIVED', `records=${todayRows.length}`);
      clearTimeout(todayNotice);
      if (document.getElementById('btn-today')?.classList.contains('active')) {
        window._mtPeriodIncomplete = false;
        showTxSync();
        allTx = todayRows; window.allTx = allTx; debouncedRender();
        if (document.getElementById('historySheet')?.classList.contains('open')) window.runRenderTaskSafely?.('история', renderHistorySheet);
      }
    }, (error) => {
      clearTimeout(todayNotice);
      if (window.fbUser?.uid !== uid) return;
      if (document.getElementById('btn-today')?.classList.contains('active')) showTxSync('Не удалось обновить данные. Сохранённые записи остаются на устройстве.');
      window.mtStartupProfiler?.stamp('TODAY_SNAPSHOT_ERROR', error.message);
      console.error('[Priority] Today data failed to load:', error);
      window.showToast('⚠️ ' + (window.firebaseErrorRu ? window.firebaseErrorRu(error) : 'Firebase не выполнил запрос. Проверьте интернет и попробуйте ещё раз.'), 'error');
    });'''
    replacement += '\n    appCleanupHandlers.push(() => { clearTimeout(todayNotice); stopTransactionsListener(); });'
    body=body[:start] + replacement + "\n\n" + body[end:]
    old='''      } else { f.value=""; t.value=""; dateRow.style.display='none'; }
      render();'''
    new='''      } else { f.value=""; t.value=""; dateRow.style.display='none'; }
      if (mode === 'today') {
        let todayRows;
        try { activeRangeRequest++; todayRows = getTodayRows(); } catch (_) { /* Called before listener initialization. */ }
        if (!Array.isArray(todayRows)) todayRows = (allTx || []).filter(tx => tx.date === getToday());
        window._mtPeriodIncomplete = !window._mtTodayConfirmed;
        if (window._mtTodayConfirmed) showTxSync();
        else showTxSync('Показаны сохранённые записи за сегодня. Сверяю с Firebase…');
        allTx=todayRows.slice(); window.allTx=allTx; render();
        window.mtStartupProfiler?.stamp('TODAY_RENDER_READY', `records=${allTx.length}`); return;
      }
      if (mode === 'yesterday') { const y=f.value; loadDateRange(y,y).then(()=>render()).catch(e=>{console.warn('[Priority] Yesterday load failed:',e.message);render();}); return; }
      if (mode === 'all') { loadDateRange('0000-01-01','9999-12-31',false,true).then(()=>render()).catch(e=>{console.warn('[Priority] Full history load failed:',e.message);render();}); return; }
      if (mode === 'custom') { const from=f.value, to=t.value||from; if(!from){render();return;} loadDateRange(from,to).then(()=>render()).catch(e=>{console.warn('[Priority] Custom range load failed:',e.message);render();}); return; }
      render();'''
    if old in body: body=body.replace(old,new,1)
    return body

def validate_priority_artifact() -> None:
    modules = list((OUT / "js").glob("inline-*.js"))
    firebase_module = next((path.read_text(encoding="utf-8") for path in modules
                            if "firebase-firestore.js" in path.read_text(encoding="utf-8")), "")
    if not re.search(r'import\(["\'][^"\']*firebase-firestore\.js["\']\)', firebase_module):
        raise ValueError("Production Firestore lazy import is missing")
    if not re.search(r'window\.fbMethods\s*=\s*\{[^}]*\bwhere\b[^}]*\bgetDocs\b', firebase_module):
        raise ValueError("Production Firebase query methods are not exposed")

    transaction_module = "\n".join(path.read_text(encoding="utf-8") for path in modules)
    required = (
        'where("date", "==", todayForPriority)',
        "TODAY_SNAPSHOT_ERROR",
        "loadDateRange",
        "_transactionRenderInProgress",
        "function renderTransactionView()",
        "window.runRenderTaskSafely",
    )
    if any(marker not in transaction_module for marker in required):
        raise ValueError("Production priority transaction loading is incomplete")
    if "window.safeRender()" in transaction_module:
        raise ValueError("Production artifact contains a recursive safe-render call")
    if 'fbMethods.onSnapshot(fbMethods.query(txRef, fbMethods.orderBy("date","desc"))' in transaction_module:
        raise ValueError("Production artifact contains the obsolete full-history listener")

def main() -> None:
    if OUT.exists(): shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    index=(ROOT/"index.html").read_text(encoding="utf-8")
    style_matches=extract_blocks(index,r"<style(?:\s[^>]*)?>(.*?)</style>")
    css_chunks=[m.group(1).strip() for m in style_matches]
    existing_css=ROOT/"style.css"
    if existing_css.exists(): css_chunks.insert(0,existing_css.read_text(encoding="utf-8"))
    (OUT/"style.css").write_text("\n\n".join(c for c in css_chunks if c).strip()+"\n",encoding="utf-8")
    index=re.sub(r"\s*<style(?:\s[^>]*)?>.*?</style>\s*",'\n  <link rel="stylesheet" href="./style.css">\n',index,flags=re.I|re.S)
    index=re.sub(r"\s*<script\s+src=[\"']/?ai_parser\.js(?:\?[^\"']*)?[\"']\s*></script>\s*","\n",index,flags=re.I)
    script_matches=extract_blocks(index,r"<script(?P<attrs>[^>]*)>(?P<body>.*?)</script>")
    script_tags=[]; script_no=0
    for match in script_matches:
        attrs=match.group("attrs") or ""; body=match.group("body")
        if re.search(r"\bsrc\s*=",attrs,flags=re.I): continue
        script_no+=1; is_module=bool(re.search(r"\btype\s*=\s*[\"']module[\"']",attrs,flags=re.I))
        if is_module: body=use_local_firebase(body, "./")
        body=patch_startup(body)
        body=patch_priority_loading(body); name=f"inline-{script_no:02d}.js"
        body=body.replace("'/sw.js'","'../sw.js'").replace('"/sw.js"','"../sw.js"').replace("'/manifest.json'","'../manifest.json'").replace('"/manifest.json"','"../manifest.json"')
        (OUT/"js").mkdir(exist_ok=True); (OUT/"js"/name).write_text(body.strip()+"\n",encoding="utf-8")
        script_tags.append(f'  <script {"type=\"module\" " if is_module else "defer "}src="./js/{name}"></script>')
    counter=0
    def replace_script(match):
        nonlocal counter
        attrs=match.group("attrs") or ""
        if re.search(r"\bsrc\s*=",attrs,flags=re.I): return match.group(0)
        counter+=1; return "\n"+script_tags[counter-1]+"\n"
    index=re.sub(r"<script(?P<attrs>[^>]*)>(?P<body>.*?)</script>",replace_script,index,flags=re.I|re.S)
    index=index.replace('href="/manifest.json"','href="./manifest.json"').replace("href='/manifest.json'","href='./manifest.json'")
    index=re.sub(r"\s*<script\s+src=[\"']/?ai_parser\.js(?:\?[^\"']*)?[\"']\s*></script>","",index,flags=re.I)
    (OUT/"js").mkdir(exist_ok=True)
    loader=ROOT/"js"/"ai-loader.js"
    if loader.exists(): shutil.copy2(loader,OUT/"js"/"ai-loader.js"); index=index.replace("</head>",'  <script defer src="./js/ai-loader.js"></script>\n</head>',1)
    profiler=ROOT/"js"/"startup-profiler.js"
    if profiler.exists(): shutil.copy2(profiler,OUT/"js"/"startup-profiler.js"); index=index.replace("</head>",'  <script defer src="./js/startup-profiler.js"></script>\n</head>',1)
    for name in ["auth.html","manifest.json","sw.js","ai_parser.js","icon.png","version.json"]:
        src=ROOT/name
        if src.exists(): shutil.copy2(src,OUT/name)
    for name in ["address-parser.js", "category-rename-panel.js", "auth-boot.js"]:
        src=ROOT/"js"/name
        if not src.exists(): raise FileNotFoundError(f"Required lazy-loaded module is missing: {src}")
        shutil.copy2(src,OUT/"js"/name)
    (OUT / "index.html").write_text(use_local_firebase(index, "./js/"), encoding="utf-8")
    auth = OUT / "auth.html"
    auth.write_text(use_local_firebase(auth.read_text(encoding="utf-8"), "./js/"), encoding="utf-8")
    prepare_firebase_assets(OUT)
    prepare_startup_shell(OUT)
    validate_priority_artifact()
    print(f"Built {OUT}: {script_no} scripts, Auth-first + today-only startup + on-demand history enabled.")
if __name__=="__main__": main()
