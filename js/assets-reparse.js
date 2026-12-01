/* 资产重新解析（空集批量重解 + 单集增量重新解析）：
 * - 空集：解析为空的集，在集数筛选、列表提示条和单集空状态提示；
 *   一键批量重新解析前先确认空集与消耗积分，确认后扣费解析，结果直接写入资产库。
 * - 单集重新解析：工具栏入口单选一集，按单集扣减积分；
 *   不动任何已有资产（不删除、不移出本集、不改图片/音色/名称/描述，手动资产不参与），
 *   仅将新解析出的资产与新服装形象直接追加写入资产库并标 NEW，已有资产仅补关联本集（不标 NEW）。
 * 弹窗四种状态：选择集数 → 解析进度 → 解析结果；空集入口走「空集确认」再进入解析进度。
 */
(function () {
  var KINDS = { char: "角色", scene: "场景", prop: "道具" };
  var STEPS = ["读取剧本", "识别角色与服装形象", "识别场景与道具", "比对已有资产", "写入新增资产"];
  var COST = 20;
  var STORE = "replica.reparse.v5";
  var DUR = 3600;

  [
    { id: "ep16", no: 16, title: "萧铭回乡祭母", roles: 0, scenes: 0, props: 0, shots: 0, status: "parse" },
    { id: "ep17", no: 17, title: "贺芷独自赴约", roles: 0, scenes: 0, props: 0, shots: 0, status: "parse" }
  ].forEach(function (ep) {
    if (!D.episodes.some(function (e) { return e.no === ep.no; })) D.episodes.push(ep);
  });

  var emptyFlags = { 16: true, 17: true };
  var reparseCount = {};
  var view = { mode: "setup", ep: 1, eps: [], result: null };
  var run = null;
  var seq = Date.now() % 100000;

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  }
  function loadJson(key, fallback) {
    try {
      var raw = sessionStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return fallback;
  }
  function saveJson(key, value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }
  function listOf(type) { return type === "char" ? D.characters : type === "scene" ? D.scenes : D.props; }
  function byName(list, name) { return list.find(function (a) { return a.name === name; }); }
  function inEp(a, ep) { return (a.eps || []).indexOf(ep) > -1; }
  function allEps() { return D.episodes.map(function (ep) { return ep.no; }); }
  function epTitle(n) {
    var ep = D.episodes.find(function (e) { return e.no === n; });
    return ep ? String(ep.title || "").replace(/^第\d+集[：:]\s*/, "") : "";
  }
  function lookEps(look) { return String(look.eps || "").split(/[,，]/).map(Number).filter(Boolean); }
  function epCounts(ep) {
    var c = { char: 0, scene: 0, prop: 0, total: 0 };
    Object.keys(KINDS).forEach(function (k) {
      c[k] = listOf(k).filter(function (a) { return inEp(a, ep); }).length;
      c.total += c[k];
    });
    return c;
  }
  function fmt(n) { return Number(n || 0).toLocaleString("en-US"); }
  function balance() { return Number(D.credits || 0); }
  function setCredits(delta) {
    D.credits = balance() + delta;
    var el = $("credits");
    if (el) el.textContent = ReplicaUI.credits();
  }

  /* ---------- 图标 ---------- */

  var WARN_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1.8 12.6 11.6H1.4Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M7 5.4v3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="7" cy="10" r=".65" fill="currentColor"/></svg>';
  var ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.46-3.54" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M11.8 2.2v2.6H9.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var CHECK_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.6 8.4 2.9 2.8 5.9-6.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var PLUS_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  var LOCK_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.6 7V5.3a2.4 2.4 0 0 1 4.8 0V7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
  var HAND_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 12.8h9.6M4.6 10.4 10.8 4.2a1.3 1.3 0 0 1 1.8 1.8L6.4 12.2H4.6Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  var CLOSE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.4 4.4 11.6 11.6M11.6 4.4 4.4 11.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  var KIND_ICON = {
    char: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.6" r="2.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3.2 13.4a4.8 4.8 0 0 1 9.6 0" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
    scene: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.4" y="3.4" width="11.2" height="9.2" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="m3.4 11.4 3.2-3.4 2.4 2.4 1.6-1.6 2.2 2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
    prop: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4 13.2 5.2v5.6L8 13.6 2.8 10.8V5.2Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M2.8 5.2 8 8l5.2-2.8M8 8v5.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>'
  };

  /* ---------- 空集 ---------- */

  function isEmptyEp(n) {
    if (!emptyFlags[n]) return false;
    return ![D.characters, D.scenes, D.props].some(function (list) { return list.some(function (a) { return inEp(a, n); }); });
  }
  function emptyEps() { return allEps().filter(isEmptyEp); }
  function epsLabel(list) { return list.map(function (n) { return "第" + n + "集"; }).join("、"); }

  function emptyPanelHtml(n) {
    return '<div class="rp-empty-ep">' +
      '<span class="rp-empty-ep-icon">' + WARN_ICON + "</span>" +
      "<h3>第" + n + "集未解析出资产</h3>" +
      "<p>暂未识别到角色、场景或道具。<br>可以重新解析本集，结果会直接写入资产库；也可以手动添加资产。</p>" +
      '<div class="rp-empty-ep-acts"><button type="button" class="btn purple" data-rp="confirm-empty" data-v="' + n + '"' + (run ? " disabled" : "") + ">重新解析本集</button>" +
      '<button type="button" class="btn" data-rp="upload">上传资产</button></div></div>';
  }
  function barEl(id, cls) {
    var el = $(id);
    if (!el) {
      el = document.createElement("div");
      el.id = id;
      el.className = cls;
      $("grid").parentNode.insertBefore(el, $("grid"));
    }
    return el;
  }
  function paintNotices() {
    if (!$("grid")) return;
    var note = barEl("rp-empty-notice", "rp-empty-notice");
    var list = emptyEps();
    if (episodeFilterNumbers.length) list = list.filter(function (n) { return episodeFilterNumbers.indexOf(n) > -1; });
    var single = episodeFilterNumbers.length === 1 && list.length === 1;
    note.hidden = !list.length || single;
    if (!note.hidden) {
      var busy = run && run.kind === "empty";
      note.innerHTML = WARN_ICON + "<span>" + epsLabel(list) + "未解析出资产</span>" +
        '<button type="button" data-rp="confirm-empty" data-v="' + list.join(",") + '"' + (run ? " disabled" : "") + ">" +
          (busy ? "空集解析中 " + Math.round(run.progress * 100) + "%" : list.length > 1 ? "全部重新解析（" + list.length + " 集）" : "重新解析第" + list[0] + "集") + "</button>";
    }
    if (single && !String(query || "").trim() && $("grid").querySelector(".asset-none")) $("grid").innerHTML = emptyPanelHtml(list[0]);
  }

  if (typeof render === "function") {
    var _render = render;
    render = function () {
      _render.apply(this, arguments);
      paintNotices();
    };
  }
  if (typeof paintEpisodeFilter === "function") {
    var _paintEpisodeFilter = paintEpisodeFilter;
    paintEpisodeFilter = function () {
      _paintEpisodeFilter.apply(this, arguments);
      document.querySelectorAll("#episode-filter-menu [data-episode-no]").forEach(function (b) {
        if (!isEmptyEp(Number(b.dataset.episodeNo))) return;
        b.classList.add("rp-ep-empty");
        b.title = "本集未解析出资产";
        b.insertAdjacentHTML("beforeend", '<i class="rp-ep-warn">' + WARN_ICON + "</i>");
      });
    };
  }

  /* ---------- 模拟增量解析数据 ---------- */

  var POOLS = [
    [
      { type: "char", name: "贺家保镖", role: "群演", desc: "贺芷身边的保镖，黑色西装、耳麦，沉默寡言" },
      { type: "scene", name: "贺家书房", desc: "夜 · 内" },
      { type: "prop", name: "银色手镯", desc: "萧母遗物，细链银镯" },
      { look: true, parent: "萧铭", name: "萧铭-白色运动外套", prompt: "萧铭换上白色运动外套出门" }
    ],
    [
      { type: "char", name: "贺家司机", role: "群演", desc: "贺家专职司机，寡言，常在车旁等候" },
      { type: "scene", name: "贺家书房", desc: "夜 · 内" },
      { type: "prop", name: "录音笔", desc: "萧铭暗中录下谈话用的黑色录音笔" }
    ],
    []
  ];

  var EMPTY_RESULTS = {
    16: [
      { type: "char", name: "萧铭" },
      { type: "char", name: "贺芷" },
      { type: "char", name: "萧母", role: "配角", desc: "萧铭已故的母亲，回忆中出现，朴素慈祥" },
      { type: "scene", name: "萧家老宅", desc: "日 · 外" },
      { type: "prop", name: "银色手镯", desc: "萧母遗物，细链银镯" }
    ],
    17: [
      { type: "char", name: "贺芷" },
      { type: "char", name: "神秘男子", role: "配角", desc: "约贺芷见面的陌生男子，戴鸭舌帽，看不清脸" },
      { type: "scene", name: "江边咖啡馆", desc: "夜 · 内" },
      { type: "prop", name: "牛皮纸信封", desc: "装着旧照片的牛皮纸信封" }
    ]
  };

  /* ---------- 增量写入（只增不改、不删、不移出） ---------- */

  function appendParsedItems(ep, items) {
    var res = { created: [], joined: [], matched: 0 };

    items.forEach(function (p) {
      if (p.look) {
        var parent = byName(D.characters, p.parent);
        if (!parent || !inEp(parent, ep)) return;
        res.matched += 1;
        parent.looksList = parent.looksList || [];
        var look = byName(parent.looksList, p.name);
        if (!look) {
          look = {
            id: "rp-" + (++seq),
            parentId: (parent.looksList[0] || {}).id,
            name: p.name,
            eps: String(ep),
            image: "",
            prompt: p.prompt || "",
            reparse: "new"
          };
          parent.looksList.push(look);
          parent.looks = (parent.looks || 0) + 1;
          res.created.push({ type: "char", look: true, name: p.name, ep: ep, note: "「" + parent.name + "」新服装形象" });
        } else if (lookEps(look).indexOf(ep) < 0) {
          look.eps = lookEps(look).concat(ep).sort(function (a, b) { return a - b; }).join(",");
          res.joined.push({ type: "char", look: true, name: p.name, ep: ep });
        }
        return;
      }

      var list = listOf(p.type);
      var hit = byName(list, p.name);
      if (hit && hit.source === "manual") return;
      res.matched += 1;
      if (!hit) {
        var item = {
          id: "rp-" + (++seq),
          name: p.name,
          desc: p.desc || "",
          status: "pending",
          eps: [ep],
          image: "",
          reparse: "new"
        };
        if (p.type === "char") {
          item.role = p.role || "配角";
          item.looks = 1;
          item.looksList = [{ id: "main", name: p.name + "-默认形象", eps: String(ep), image: "", prompt: item.desc }];
        }
        list.push(item);
        res.created.push({ type: p.type, name: p.name, ep: ep, note: (p.role ? p.role + " · " : "") + (p.desc || "") });
      } else if (!inEp(hit, ep)) {
        hit.eps = (hit.eps || []).concat(ep).sort(function (a, b) { return a - b; });
        res.joined.push({ type: p.type, name: p.name, ep: ep });
      }
    });

    if (res.matched > 0) delete emptyFlags[ep];
    return res;
  }

  function refreshLibrary() {
    paintEntry();
    paintEpisodeFilter();
    render();
    if (typeof syncGenButton === "function") syncGenButton();
    if (typeof renderReadyBanner === "function") renderReadyBanner();
  }

  function collectResult(cur) {
    var out = { kind: cur.kind, eps: cur.eps, created: [], joined: [], kept: 0, still: [], refund: 0 };
    cur.eps.forEach(function (ep) {
      out.kept += epCounts(ep).total;
      var items;
      if (cur.kind === "empty" || isEmptyEp(ep)) items = EMPTY_RESULTS[ep] || [];
      else {
        var idx = reparseCount[ep] || 0;
        reparseCount[ep] = idx + 1;
        items = POOLS[Math.min(idx, POOLS.length - 1)] || [];
      }
      var res = appendParsedItems(ep, items);
      if (res.matched === 0 && isEmptyEp(ep)) { out.still.push(ep); out.refund += COST; return; }
      out.created = out.created.concat(res.created);
      out.joined = out.joined.concat(res.joined);
    });
    if (out.refund) setCredits(out.refund);
    return out;
  }

  function resultToast(r) {
    var head = epsLabel(r.eps.filter(function (n) { return r.still.indexOf(n) < 0; }));
    var parts = [];
    if (head) {
      if (r.created.length || r.joined.length) {
        var d = [];
        if (r.created.length) d.push("新增 " + r.created.length + " 项");
        if (r.joined.length) d.push("补充关联 " + r.joined.length + " 项");
        parts.push(head + "解析完成，" + d.join("、"));
      } else parts.push(head + "解析完成，未发现新增资产");
    }
    if (r.still.length) parts.push(epsLabel(r.still) + "仍未解析出资产，已退回 " + r.refund + " 积分");
    return parts.join("；");
  }

  /* ---------- 解析任务 ---------- */

  function persistRun() {
    if (!run) { try { sessionStorage.removeItem(STORE); } catch (e) {} return; }
    saveJson(STORE, { status: run.status, kind: run.kind, eps: run.eps, cost: run.cost, progress: run.progress, startedAt: run.startedAt, duration: run.duration });
  }
  function resumeTimer() {
    if (!run) return;
    if (run.timer) clearInterval(run.timer);
    run.timer = setInterval(function () {
      if (!run) return;
      run.progress = Math.min(1, (Date.now() - run.startedAt) / run.duration);
      paintEntry();
      persistRun();
      if (run.kind === "empty") paintNotices();
      if (isOpen()) paintSheet();
      if (run.progress >= 1) finishRun();
    }, 120);
  }
  function finishRun() {
    if (!run) return;
    if (run.timer) clearInterval(run.timer);
    var cur = run;
    run = null;
    persistRun();
    var r = collectResult(cur);
    refreshLibrary();
    if (isOpen()) {
      view.mode = "result";
      view.result = r;
      paintSheet();
    } else {
      ReplicaUI.toast(resultToast(r));
    }
  }
  function startRun(kind, eps) {
    if (run || !eps.length) return;
    var cost = eps.length * COST;
    if (balance() < cost) { ReplicaUI.toast("积分不足，请先充值"); return; }
    setCredits(-cost);
    run = { status: "running", kind: kind, eps: eps, cost: cost, progress: 0, timer: 0, startedAt: Date.now(), duration: DUR };
    view.mode = "running";
    paintEntry();
    paintNotices();
    paintSheet();
    persistRun();
    resumeTimer();
  }
  function cancelRun() {
    if (!run) return;
    if (run.timer) clearInterval(run.timer);
    var refund = run.cost;
    setCredits(refund);
    run = null;
    persistRun();
    paintEntry();
    paintNotices();
    closeSheet();
    ReplicaUI.toast("已取消解析，" + refund + " 积分已退回，资产库没有变化");
  }
  function restore() {
    var data = loadJson(STORE, null);
    if (!data || data.status !== "running") return;
    run = { status: "running", kind: data.kind || "single", eps: data.eps || [], cost: data.cost || COST, progress: data.progress || 0, startedAt: data.startedAt, duration: data.duration || DUR, timer: 0 };
    if (!run.eps.length) { run = null; persistRun(); return; }
    if (Date.now() - run.startedAt >= run.duration) finishRun();
    else { resumeTimer(); ReplicaUI.toast("已恢复后台解析任务：" + epsLabel(run.eps)); }
  }

  /* ---------- 入口按钮 ---------- */

  function paintEntry() {
    var btn = $("rp-entry");
    if (!btn) return;
    btn.classList.toggle("is-running", !!run);
    var who = run ? (run.eps.length > 1 ? run.eps.length + " 集" : "第" + run.eps[0] + "集") : "";
    btn.innerHTML = ICON + "<span>" + (run ? who + "解析中 " + Math.round(run.progress * 100) + "%" : "重新解析") + "</span>";
    btn.title = run ? "正在重新解析" + epsLabel(run.eps) + "，点击查看进度" : "按最新剧本重新解析某一集，仅新增资产、不动已有资产";
  }

  /* ---------- 弹窗 ---------- */

  function sheet() {
    var el = $("rp-sheet");
    if (!el) {
      el = document.createElement("div");
      el.className = "rp-mask";
      el.id = "rp-sheet";
      el.hidden = true;
      el.innerHTML = '<div class="rp-dialog" role="dialog" aria-modal="true" aria-labelledby="rp-title"></div>';
      document.body.appendChild(el);
    }
    return el;
  }
  function isOpen() { var el = $("rp-sheet"); return !!el && !el.hidden; }
  function openSheet(mode) {
    view.mode = run ? "running" : mode;
    sheet().hidden = false;
    paintSheet();
  }
  function closeSheet() {
    var el = $("rp-sheet");
    if (el) el.hidden = true;
    if (view.mode === "result") { view.mode = "setup"; view.result = null; }
  }
  function openSetup(ep) {
    if (!run) view.ep = ep || (episodeFilterNumbers.length ? episodeFilterNumbers[0] : 1);
    openSheet("setup");
  }
  function openEmptyConfirm(eps) {
    eps = eps.filter(isEmptyEp);
    if (run || !eps.length) return;
    view.eps = eps;
    openSheet("empty");
  }

  function headHtml(tone, icon, title, sub, closable) {
    return '<div class="rp-head">' +
      '<span class="rp-head-icon is-' + tone + '">' + icon + "</span>" +
      '<div class="rp-head-text"><h3 id="rp-title">' + title + "</h3><p>" + sub + "</p></div>" +
      (closable === false ? "" : '<button type="button" class="rp-x" data-rp="close" aria-label="关闭">' + CLOSE_ICON + "</button>") +
    "</div>";
  }
  function summaryHtml(rows) {
    return '<dl class="rp-summary">' + rows.map(function (r) {
      return "<div><dt>" + r[0] + "</dt><dd" + (r[2] ? ' class="' + r[2] + '"' : "") + ">" + r[1] + "</dd></div>";
    }).join("") + "</dl>";
  }
  function costHtml(cost) {
    var short = balance() < cost;
    return '<span class="rp-cost-num">✦ ' + fmt(cost) + '</span><small class="' + (short ? "is-short" : "") + '">余额 ' + fmt(balance()) + "</small>";
  }

  function paintSheet() {
    var box = sheet().firstChild;
    box.className = "rp-dialog is-" + view.mode;
    if (view.mode === "running" && run) box.innerHTML = runningHtml();
    else if (view.mode === "result" && view.result) box.innerHTML = resultHtml(view.result);
    else if (view.mode === "empty") box.innerHTML = emptyConfirmHtml();
    else box.innerHTML = setupHtml();
  }

  function setupHtml() {
    var ep = view.ep;
    var empty = isEmptyEp(ep);
    var c = epCounts(ep);
    var short = balance() < COST;
    var picker = '<div class="rp-eps" role="radiogroup" aria-label="选择集数">' + allEps().map(function (n) {
      var warn = isEmptyEp(n);
      return '<button type="button" role="radio" aria-checked="' + (ep === n) + '" class="' + (ep === n ? "on" : "") + (warn ? " is-empty" : "") + '" data-rp="ep" data-v="' + n + '"' +
        (warn ? ' title="本集未解析出资产"' : "") + ">" + n + "</button>";
    }).join("") + "</div>";
    var epCard = '<div class="rp-ep-card' + (empty ? " is-empty" : "") + '">' +
      '<div class="rp-ep-card-main"><b>第' + ep + "集</b><span>" + esc(epTitle(ep)) + "</span></div>" +
      (empty
        ? '<span class="rp-ep-card-tag">' + WARN_ICON + "暂无资产</span>"
        : '<div class="rp-ep-card-stats">' + Object.keys(KINDS).map(function (k) {
            return "<span>" + KINDS[k] + "<b>" + c[k] + "</b></span>";
          }).join("") + "</div>") +
    "</div>";
    var promises = '<ul class="rp-promises">' +
      '<li class="is-add"><i>' + PLUS_ICON + "</i><div><b>只新增</b><span>新资产入库标 NEW</span></div></li>" +
      '<li><i>' + LOCK_ICON + "</i><div><b>已有不动</b><span>图片音色都保留</span></div></li>" +
      '<li><i>' + HAND_ICON + "</i><div><b>手动资产</b><span>不参与不受影响</span></div></li>" +
    "</ul>";
    return headHtml("purple", ICON, "重新解析", "按最新剧本再解析一集，补齐漏掉的角色、场景和道具") +
      '<section class="rp-sec"><div class="rp-label"><span>选择集数</span><small>单选 · <i class="rp-dot"></i>未解析出资产</small></div>' + picker + epCard + "</section>" +
      promises +
      summaryHtml([
        ["本集已有资产", empty ? "无" : c.total + " 项 · 保持不变"],
        ["消耗积分", costHtml(COST), "rp-cost"]
      ]) +
      '<p class="rp-foot-note' + (short ? " is-error" : "") + '">' + (short ? "积分不足，请先充值后再解析" : "取消或解析失败会全额退回积分；解析完成但没有新增资产时不退") + "</p>" +
      '<div class="rp-acts"><button type="button" class="btn" data-rp="close">取消</button>' +
        '<button type="button" class="btn purple" data-rp="start" data-v="' + ep + '"' + (short ? " disabled" : "") + ">开始解析</button></div>";
  }

  function emptyConfirmHtml() {
    var eps = view.eps.filter(isEmptyEp);
    var cost = eps.length * COST;
    var short = balance() < cost;
    return headHtml("amber", WARN_ICON, "重新解析空集", eps.length > 1 ? "以下 " + eps.length + " 集暂未解析出资产，可一起重新解析" : "第" + eps[0] + "集暂未解析出资产") +
      '<ul class="rp-ep-list">' + eps.map(function (n) {
        return '<li><span class="rp-ep-no">' + n + '</span><div><b>第' + n + "集</b><span>" + esc(epTitle(n)) + '</span></div><em>✦ ' + COST + "</em></li>";
      }).join("") + "</ul>" +
      '<ul class="rp-promises is-compact">' +
        '<li class="is-add"><i>' + PLUS_ICON + "</i><div><b>直接写入资产库</b><span>新资产标 NEW，不需要再确认</span></div></li>" +
        '<li><i>' + LOCK_ICON + "</i><div><b>已有资产不动</b><span>只补充关联到这些集</span></div></li>" +
      "</ul>" +
      summaryHtml([
        ["解析集数", "共 " + eps.length + " 集"],
        ["消耗积分", costHtml(cost), "rp-cost"]
      ]) +
      '<p class="rp-foot-note' + (short ? " is-error" : "") + '">' + (short ? "积分不足，请先充值后再解析" : "取消、解析失败，或某集仍未解析出资产，会退回该集积分") + "</p>" +
      '<div class="rp-acts"><button type="button" class="btn" data-rp="close">取消</button>' +
        '<button type="button" class="btn purple" data-rp="start-empty" data-v="' + eps.join(",") + '"' + (short ? " disabled" : "") + ">确认解析 " + eps.length + " 集</button></div>";
  }

  function runningHtml() {
    var pct = Math.round(run.progress * 100);
    var at = Math.min(STEPS.length - 1, Math.floor(run.progress * STEPS.length));
    return headHtml("purple is-spin", ICON, "正在解析" + (run.eps.length > 1 ? " " + run.eps.length + " 集" : "第" + run.eps[0] + "集"), (run.eps.length > 1 ? epsLabel(run.eps) + " · " : "") + "已预扣 " + run.cost + " 积分") +
      '<div class="rp-meter"><div class="rp-meter-top"><b>' + esc(STEPS[at]) + "…</b><span>" + pct + '%</span></div><div class="rp-progress"><i style="width:' + pct + '%"></i></div></div>' +
      '<ol class="rp-steps">' + STEPS.map(function (s, i) {
        var st = i < at ? "done" : i === at ? "on" : "";
        return '<li class="' + st + '"><i>' + (st === "done" ? CHECK_ICON : "") + "</i><span>" + esc(s) + "</span></li>";
      }).join("") + "</ol>" +
      '<p class="rp-foot-note">关闭弹窗不影响解析，进度会显示在工具栏「重新解析」按钮上</p>' +
      '<div class="rp-acts"><button type="button" class="btn rp-ghost-danger" data-rp="cancel-run">取消解析</button>' +
        '<button type="button" class="btn purple" data-rp="close">后台运行</button></div>';
  }

  function resultHtml(r) {
    var done = r.eps.filter(function (n) { return r.still.indexOf(n) < 0; });
    var nothing = !r.created.length && !r.joined.length;
    var allStill = !done.length;
    var tone = allStill ? "amber" : "green";
    var icon = allStill ? WARN_ICON : CHECK_ICON;
    var title = allStill ? epsLabel(r.still) + "仍未解析出资产" : (r.eps.length > 1 ? epsLabel(done) : "第" + done[0] + "集") + "解析完成";
    var sub = allStill ? "已退回 " + r.refund + " 积分，可以检查剧本后再试，或手动添加资产" : nothing ? "没有发现新的资产，本集资产已经完整" : "新资产已写入资产库，原有资产没有任何改动";
    var stats = '<div class="rp-stats' + (r.kept ? "" : " is-two") + '">' +
      '<div class="' + (r.created.length ? "is-add" : "is-zero") + '"><b>' + r.created.length + "</b><span>新增资产</span></div>" +
      '<div class="' + (r.joined.length ? "" : "is-zero") + '"><b>' + r.joined.length + "</b><span>" + (r.eps.length > 1 ? "补充关联已有资产" : "补充关联本集") + "</span></div>" +
      (r.kept ? "<div><b>" + r.kept + "</b><span>原有资产未改动</span></div>" : "") +
    "</div>";
    var list = r.created.length
      ? '<div class="rp-new-list"><div class="rp-new-head">新增资产<small>状态为待生成，可在资产库里生成图片</small></div><ul>' + r.created.map(function (e) {
          return '<li><span class="rp-kind is-' + e.type + '">' + KIND_ICON[e.type] + "</span>" +
            '<div><b>' + esc(e.name) + '<i class="rp-new">NEW</i></b><span>' + (r.eps.length > 1 ? "第" + e.ep + "集 · " : "") + esc(e.look ? e.note : (KINDS[e.type] + (e.note ? " · " + e.note : ""))) + "</span></div></li>";
        }).join("") + "</ul></div>"
      : "";
    var still = r.still.length && !allStill
      ? '<p class="rp-foot-note is-warn">' + epsLabel(r.still) + "仍未解析出资产，已退回 " + r.refund + " 积分</p>"
      : "";
    var primary = allStill || nothing
      ? '<button type="button" class="btn purple" data-rp="close">' + (allStill ? "知道了" : "完成") + "</button>"
      : '<button type="button" class="btn" data-rp="close">完成</button><button type="button" class="btn purple" data-rp="view-eps" data-v="' + done.join(",") + '">查看' + (done.length > 1 ? "这些集" : "第" + done[0] + "集") + "资产</button>";
    return headHtml(tone, icon, title, sub) +
      (allStill ? "" : stats) + list + still +
      '<div class="rp-acts">' + primary + "</div>";
  }

  /* ---------- 卡片 NEW 标记与查看清除 ---------- */

  window.reparseTagHtml = function (a) {
    if (!a || a.reparse !== "new") return "";
    return '<span class="tag asset-reparse is-new" title="重新解析后新增的资产">NEW</span>';
  };
  if (typeof subCardHtml === "function") {
    var _subCardHtml = subCardHtml;
    subCardHtml = function (row, entry) {
      var html = _subCardHtml(row, entry);
      if (entry.look.reparse !== "new") return html;
      return html.replace('<span class="tag asset-sub-tag">子角色</span>', '<span class="tag asset-sub-tag">子角色</span>' + reparseTagHtml(entry.look));
    };
  }
  if (typeof fillLookForm === "function") {
    var _fillLookForm = fillLookForm;
    fillLookForm = function (look) {
      var ret = _fillLookForm.apply(this, arguments);
      var seen = false;
      if (currentChar && currentChar.reparse === "new") { delete currentChar.reparse; seen = true; }
      if (look && look.reparse === "new") { delete look.reparse; seen = true; }
      if (seen) render();
      return ret;
    };
  }

  /* ---------- 交互 ---------- */

  function numList(v) { return String(v).split(",").map(Number).filter(Boolean); }

  document.addEventListener("click", function (e) {
    if (e.target.id === "rp-sheet") { closeSheet(); return; }
    if (e.target.closest("#rp-entry")) { openSetup(); return; }
    var t = e.target.closest("[data-rp]");
    if (!t || t.disabled) return;
    var act = t.dataset.rp;
    if (act === "confirm-empty") { openEmptyConfirm(numList(t.dataset.v)); return; }
    if (act === "start-empty") { startRun("empty", numList(t.dataset.v).filter(isEmptyEp)); return; }
    if (act === "start") { startRun("single", [view.ep]); return; }
    if (act === "ep") { view.ep = Number(t.dataset.v); paintSheet(); return; }
    if (act === "upload") { $("upload-asset").click(); return; }
    if (act === "close") { closeSheet(); return; }
    if (act === "cancel-run") { cancelRun(); return; }
    if (act === "view-eps") {
      episodeFilterNumbers = numList(t.dataset.v);
      closeSheet();
      refreshLibrary();
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || !isOpen()) return;
    closeSheet();
    e.stopImmediatePropagation();
  }, true);

  window.Reparse = {
    getRun: function () { return run; },
    emptyEps: emptyEps
  };

  var anchor = $("upload-asset");
  if (anchor) {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn rp-entry";
    btn.id = "rp-entry";
    anchor.parentNode.insertBefore(btn, anchor);
    paintEntry();
  }
  restore();
})();
