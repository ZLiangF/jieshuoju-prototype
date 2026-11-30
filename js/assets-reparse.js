/* 资产重新解析：按单集 / 多集 / 全剧，重新识别角色（含服装形象）、场景、道具。
 * 解析结果先进入变更确认，逐项采纳后才写入资产库；不自动删除资产，不覆盖已生成的图片和音色，手动新增的资产不参与比对。
 */
(function () {
  var KINDS = { char: "角色", scene: "场景", prop: "道具" };
  var CHANGE = {
    add: { tag: "新增", cls: "add" },
    look: { tag: "新增形象", cls: "add" },
    dup: { tag: "可能重复", cls: "dup" },
    change: { tag: "有变化", cls: "change" },
    gone: { tag: "不再出现", cls: "gone" }
  };
  var STEPS = ["读取剧本", "识别角色与服装形象", "识别场景", "识别道具", "与现有资产比对"];
  var TOTAL_EPS = Math.max.apply(null, [].concat.apply([], D.characters.concat(D.scenes, D.props).map(function (a) { return a.eps || [1]; })));

  var cfg = { scope: "eps", eps: [], types: { char: true, scene: true, prop: true }, note: "" };
  var run = null;
  var seq = 0;
  var STORE = "replica.reparse.v1";
  var DUR = 3200;

  function $(id) { return document.getElementById(id); }
  function findById(id) {
    if (!id) return null;
    var lists = [D.characters, D.scenes, D.props];
    for (var i = 0; i < lists.length; i++) {
      for (var j = 0; j < lists[i].length; j++) if (lists[i][j].id === id) return lists[i][j];
    }
    return null;
  }
  function stillExists(item) {
    if (!item) return false;
    return D.characters.indexOf(item) > -1 || D.scenes.indexOf(item) > -1 || D.props.indexOf(item) > -1;
  }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  }
  function allEps() { var list = []; for (var i = 1; i <= TOTAL_EPS; i++) list.push(i); return list; }
  function scopeEps() { return cfg.scope === "all" ? allEps() : cfg.eps.slice(); }
  function scopeText(eps) {
    if (eps.length === TOTAL_EPS) return "全剧 " + TOTAL_EPS + " 集";
    if (eps.length <= 4) return eps.map(function (n) { return "第" + n + "集"; }).join("、");
    return "已选 " + eps.length + " 集";
  }
  function typeText(types) {
    return Object.keys(KINDS).filter(function (k) { return types[k]; }).map(function (k) { return KINDS[k]; }).join("、");
  }
  function hits(eps, scope) { return (eps || []).some(function (n) { return scope.indexOf(n) > -1; }); }
  function byName(list, name) { return list.find(function (a) { return a.name === name; }); }
  function listOf(type) { return type === "char" ? D.characters : type === "scene" ? D.scenes : D.props; }
  function parsed(type) { return listOf(type).filter(function (a) { return a.source !== "manual"; }); }
  function epsLabel(eps) { return eps.length === TOTAL_EPS ? "全剧" : "第" + eps.join("、") + "集"; }
  function refCount(item) { return item.id.length % 3; }

  /* ---------- 模拟解析结果：与现有资产比对后的变更 ---------- */

  function buildChanges(scope, types) {
    var out = [];
    var first = scope[0];
    function push(c) { c.key = "c" + (++seq); c.on = c.on !== false; out.push(c); }

    if (types.char) {
      if (!byName(D.characters, "贺家保镖")) {
        push({ type: "char", kind: "add", name: "贺家保镖", meta: "群演 · " + epsLabel(scope.slice(0, 2)), detail: ["贺芷身边的保镖，黑色西装、耳麦，沉默寡言"], data: { role: "群演", desc: "贺芷身边的保镖，黑色西装、耳麦，沉默寡言", eps: scope.slice(0, 2) } });
      }
      var xm = D.characters[0];
      if (xm && !byName(xm.looksList || [], "萧铭-白色运动外套")) {
        push({ type: "char", kind: "look", name: "萧铭-白色运动外套", target: xm, image: xm.image, meta: "萧铭的服装形象 · 第" + first + "集", detail: ["剧本：「萧铭换上白色运动外套出门」"], data: { eps: [first] } });
      }
      var hz = byName(D.characters, "贺芷");
      if (hz && hits(hz.eps, scope)) {
        push({ type: "char", kind: "dup", name: "贺总", target: hz, image: hz.image, meta: "新识别 · 第" + first + "集", detail: ["名称与「贺芷」不同，但描述高度相似（贺家掌权人、黑色套装）"], choice: "merge" });
      }
      var changed = parsed("char").filter(function (c) { return c.desc && hits(c.eps, scope) && c !== xm && c !== hz; })[0];
      if (changed) {
        push({ type: "char", kind: "change", name: changed.name, target: changed, image: changed.image, meta: "描述更新", detail: ["原：" + changed.desc, "新：" + changed.desc + "；本集情绪崩溃，妆容凌乱"], data: { desc: changed.desc + "；本集情绪崩溃，妆容凌乱" }, baseDesc: changed.desc });
      }
      var gone = parsed("char").filter(function (c) { return c.role !== "主角" && hits(c.eps, scope) && c !== changed; }).slice(-1)[0];
      if (gone) {
        var refs = refCount(gone) + 1;
        push({ type: "char", kind: "gone", name: gone.name, target: gone, image: gone.image, meta: epsLabel(scope.filter(function (n) { return gone.eps.indexOf(n) > -1; })) + "剧本里不再出现", detail: ["仍被 " + refs + " 个分镜引用，建议保留"], on: false, refs: refs });
      }
    }
    if (types.scene) {
      if (!byName(D.scenes, "贺家书房")) {
        push({ type: "scene", kind: "add", name: "贺家书房", meta: "夜 · 内 · 第" + first + "集", detail: ["红木书桌、落地书架，台灯昏黄"], data: { desc: "夜 · 内", eps: [first] } });
      }
      var inScene = parsed("scene").filter(function (s) { return hits(s.eps, scope); });
      if (inScene[0]) {
        var s0 = inScene[0];
        var nd = s0.desc && s0.desc.indexOf("日") === 0 ? s0.desc.replace("日", "夜") : "夜 · 内";
        push({ type: "scene", kind: "change", name: s0.name, target: s0, image: s0.image, meta: "时间与光线更新", detail: ["原：" + (s0.desc || "—"), "新：" + nd + "（剧本改为夜戏）"], data: { desc: nd }, baseDesc: s0.desc || "" });
      }
      if (inScene[1]) {
        push({ type: "scene", kind: "gone", name: inScene[1].name, target: inScene[1], image: inScene[1].image, meta: epsLabel(scope.filter(function (n) { return inScene[1].eps.indexOf(n) > -1; })) + "剧本里不再出现", detail: ["没有分镜引用，可以移出所选集"], refs: 0 });
      }
    }
    if (types.prop) {
      if (!byName(D.props, "银色手镯")) {
        push({ type: "prop", kind: "add", name: "银色手镯", meta: "第" + first + "集", detail: ["萧母遗物，细链银镯"], data: { eps: [first] } });
      }
      var papers = byName(D.props, "离婚协议");
      if (papers && !byName(D.props, "离婚协议书")) {
        push({ type: "prop", kind: "dup", name: "离婚协议书", target: papers, image: papers.image, meta: "新识别 · 第" + first + "集", detail: ["与已有道具「离婚协议」名称相近"], choice: "merge" });
      }
      var inProp = parsed("prop").filter(function (p) { return hits(p.eps, scope) && p !== papers; });
      if (inProp[0]) {
        push({ type: "prop", kind: "gone", name: inProp[0].name, target: inProp[0], image: inProp[0].image, meta: epsLabel(scope.filter(function (n) { return inProp[0].eps.indexOf(n) > -1; })) + "剧本里不再出现", detail: ["没有分镜引用，可以移出所选集"], refs: 0 });
      }
    }
    return out;
  }

  function unchangedCount(scope, types, changes) {
    var touched = {};
    changes.forEach(function (c) { if (c.target) touched[c.target.id] = true; });
    var n = 0;
    Object.keys(KINDS).forEach(function (k) {
      if (!types[k]) return;
      parsed(k).forEach(function (a) { if (hits(a.eps, scope) && !touched[a.id]) n += 1; });
    });
    return n;
  }

  /* ---------- 写入资产库 ---------- */

  function epsString(eps) { return eps.join(","); }

  function syncConflicts() {
    if (!run || !run.changes) return;
    run.changes.forEach(function (c) {
      if (c.kind === "change" && c.target && typeof c.baseDesc === "string" && c.target.desc !== c.baseDesc) {
        markConflict(c, "你已在待确认期间修改了该资产描述，默认不采纳，以你的修改为准");
      }
      if (c.target && !stillExists(c.target)) {
        c.deleted = true;
        c.on = false;
        c.target = null;
      }
    });
  }
  function markConflict(c, reason) {
    if (c.conflict) return;
    c.conflict = true;
    c.on = false;
    if (c.detail.indexOf(reason) < 0) c.detail = c.detail.concat([reason]);
  }
  function assetTouched(item) {
    if (!run || run.status !== "ready" || !item) return;
    var hit = false;
    run.changes.forEach(function (c) {
      if (c.kind !== "change" || c.target !== item) return;
      markConflict(c, "你已在待确认期间修改了该资产，默认不采纳，以你的修改为准");
      hit = true;
    });
    if (!hit) return;
    persist();
    if ($("rp-review") && !$("rp-review").hidden) paintReview();
    else ReplicaUI.toast("「" + item.name + "」的解析变更已标为冲突，默认不采纳");
  }
  function assetsDeleted(ids) {
    if (!run || !run.changes || !ids || !ids.length) return;
    var hit = false;
    run.changes.forEach(function (c) {
      var tid = c.target ? c.target.id : c.targetId;
      if (!tid || ids.indexOf(tid) < 0) return;
      c.deleted = true;
      c.on = false;
      c.target = null;
      hit = true;
    });
    if (!hit) return;
    persist();
    if ($("rp-review") && !$("rp-review").hidden) paintReview();
  }
  function serializeChange(c) {
    return {
      key: c.key, type: c.type, kind: c.kind, name: c.name, meta: c.meta, detail: c.detail.slice(),
      on: c.on, refs: c.refs, choice: c.choice, conflict: !!c.conflict, deleted: !!c.deleted,
      image: c.image || "", data: c.data || null, baseDesc: c.baseDesc,
      targetId: c.target ? c.target.id : c.targetId || null
    };
  }
  function hydrateChange(raw) {
    var c = Object.assign({}, raw);
    c.detail = (raw.detail || []).slice();
    c.target = findById(raw.targetId);
    if (raw.targetId && !c.target) { c.deleted = true; c.on = false; }
    return c;
  }
  function persist() {
    try {
      if (!run) { sessionStorage.removeItem(STORE); return; }
      sessionStorage.setItem(STORE, JSON.stringify({
        status: run.status,
        progress: run.progress,
        scope: run.scope,
        types: run.types,
        scopeLabel: run.scopeLabel,
        typeLabel: run.typeLabel,
        unchanged: run.unchanged,
        view: run.view,
        startedAt: run.startedAt,
        duration: run.duration || DUR,
        note: cfg.note,
        changes: (run.changes || []).map(serializeChange)
      }));
    } catch (e) {}
  }
  function clearPersist() { try { sessionStorage.removeItem(STORE); } catch (e) {} }
  function resumeTimer() {
    if (!run || run.status !== "running") return;
    if (run.timer) clearInterval(run.timer);
    run.timer = setInterval(function () {
      if (!run || run.status !== "running") return;
      var elapsed = Date.now() - run.startedAt;
      run.progress = Math.min(1, elapsed / (run.duration || DUR));
      paintEntry();
      persist();
      if ($("rp-setup") && !$("rp-setup").hidden) paintSetup();
      if (run.progress >= 1) finishRun();
    }, 120);
  }
  function finishRun() {
    if (!run) return;
    if (run.timer) clearInterval(run.timer);
    run.status = "ready";
    run.progress = 1;
    if (!run.changes || !run.changes.length) {
      run.changes = buildChanges(run.scope, run.types);
      run.unchanged = unchangedCount(run.scope, run.types, run.changes);
      run.view = Object.keys(KINDS).filter(function (k) { return run.types[k]; })[0];
    }
    syncConflicts();
    paintEntry();
    persist();
    var visible = $("rp-setup") && !$("rp-setup").hidden;
    closeSetup();
    if (visible) openReview();
    else ReplicaUI.toast(run.scopeLabel + "解析完成：" + run.changes.length + " 项变更待确认，点「解析结果」查看");
  }
  function restore() {
    try {
      var raw = sessionStorage.getItem(STORE);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (!data || !data.status) return;
      run = {
        status: data.status,
        progress: data.progress || 0,
        scope: data.scope || [],
        types: data.types || { char: true, scene: true, prop: true },
        scopeLabel: data.scopeLabel || scopeText(data.scope || []),
        typeLabel: data.typeLabel || typeText(data.types || {}),
        unchanged: data.unchanged || 0,
        view: data.view,
        startedAt: data.startedAt || Date.now(),
        duration: data.duration || DUR,
        timer: 0,
        changes: (data.changes || []).map(hydrateChange)
      };
      if (data.note != null) cfg.note = data.note;
      if (run.status === "running") {
        if (Date.now() - run.startedAt >= (run.duration || DUR)) finishRun();
        else resumeTimer();
      } else if (run.status === "ready") {
        syncConflicts();
      }
      paintEntry();
      if (run.status === "ready") {
        ReplicaUI.toast("已恢复上次解析结果，共 " + run.changes.length + " 项待确认");
      } else if (run.status === "running") {
        ReplicaUI.toast("已恢复后台解析任务：" + run.scopeLabel);
      }
    } catch (e) { clearPersist(); run = null; }
  }
  function apply() {
    syncConflicts();
    var applied = 0;
    var created = 0;
    var skipped = 0;
    run.changes.forEach(function (c) {
      if (!c.on) return;
      if (c.deleted || ((c.kind === "dup" || c.kind === "look" || c.kind === "change" || c.kind === "gone") && !stillExists(c.target))) {
        skipped += 1;
        return;
      }
      applied += 1;
      var list = listOf(c.type);
      if (c.kind === "add" || (c.kind === "dup" && c.choice === "new")) {
        var eps = c.data ? c.data.eps : run.scope.slice(0, 1);
        var id = "rp-" + c.key;
        var item = { id: id, name: c.name, desc: c.data && c.data.desc || "", status: "pending", eps: eps.slice(), image: "", reparse: "new" };
        if (c.type === "char") {
          item.role = c.data && c.data.role || "配角";
          item.looks = 1;
          item.looksList = [{ id: "main", name: c.name + "-默认形象", eps: epsString(eps), image: "", prompt: item.desc }];
        }
        list.push(item);
        created += 1;
        return;
      }
      if (c.kind === "dup") {
        run.scope.forEach(function (n) { if (c.target.eps.indexOf(n) < 0) c.target.eps.push(n); });
        c.target.eps.sort(function (a, b) { return a - b; });
        c.target.reparse = c.target.reparse || "updated";
        return;
      }
      if (c.kind === "look") {
        c.target.looksList.push({ id: "rp-" + c.key, parentId: (c.target.looksList[0] || {}).id, name: c.name, eps: epsString(c.data.eps), image: c.target.image, prompt: c.detail[0] });
        c.target.looks = (c.target.looks || 0) + 1;
        c.target.reparse = "updated";
        created += 1;
        return;
      }
      if (c.kind === "change") {
        if (c.data.desc) c.target.desc = c.data.desc;
        c.target.reparse = "updated";
        return;
      }
      if (c.kind === "gone") {
        c.target.eps = c.target.eps.filter(function (n) { return run.scope.indexOf(n) < 0; });
        c.target.reparse = c.target.eps.length ? "updated" : "gone";
      }
    });
    var summary = run.scopeLabel;
    run = null;
    clearPersist();
    paintEntry();
    closeReview();
    render();
    if (typeof syncGenButton === "function") syncGenButton();
    if (typeof renderReadyBanner === "function") renderReadyBanner();
    var msg = applied ? "已应用 " + applied + " 项变更（" + summary + "）" + (created ? "，新增 " + created + " 项待生成" : "") : "没有采纳任何变更，资产库保持不变";
    if (skipped) msg += "，跳过 " + skipped + " 项已删除资产";
    ReplicaUI.toast(msg);
  }

  /* ---------- 入口按钮 ---------- */

  var ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.46-3.54" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M11.8 2.2v2.6H9.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function paintEntry() {
    var btn = $("rp-entry");
    if (!btn) return;
    btn.classList.toggle("is-running", !!(run && run.status === "running"));
    btn.classList.toggle("is-ready", !!(run && run.status === "ready"));
    btn.innerHTML = ICON + "<span>" + (!run ? "重新解析" : run.status === "running" ? "解析中 " + Math.round(run.progress * 100) + "%" : "解析结果 " + run.changes.length) + "</span>";
    btn.title = !run ? "按最新剧本重新识别角色、场景、道具" : run.status === "running" ? "正在重新解析" + run.scopeLabel + "，点击查看进度" : run.scopeLabel + "的解析结果待确认";
  }

  /* ---------- 弹窗：设置 / 进度 ---------- */

  function maskEl(id, cls) {
    var el = $(id);
    if (!el) {
      el = document.createElement("div");
      el.className = "rp-mask";
      el.id = id;
      el.hidden = true;
      el.innerHTML = '<div class="' + cls + '" role="dialog" aria-modal="true"></div>';
      document.body.appendChild(el);
    }
    return el;
  }
  function openSetup() {
    if (run && run.status === "ready") { openReview(); return; }
    if (!run) {
      cfg.eps = episodeFilterNumbers.length ? episodeFilterNumbers.slice() : [1];
      cfg.scope = "eps";
      cfg.types = { char: true, scene: true, prop: true };
      cfg.types[tab] = true;
    }
    maskEl("rp-setup", "rp-sheet").hidden = false;
    paintSetup();
  }
  function closeSetup() { var el = $("rp-setup"); if (el) el.hidden = true; }

  function paintSetup() {
    var box = $("rp-setup").firstChild;
    if (run && run.status === "running") {
      var at = Math.min(STEPS.length - 1, Math.floor(run.progress * STEPS.length));
      box.innerHTML =
        '<div class="rp-head"><div><h3>正在重新解析</h3><p>' + esc(run.scopeLabel) + " · " + esc(run.typeLabel) + '</p></div><button type="button" class="rp-x" data-rp="close-setup" aria-label="关闭">×</button></div>' +
        '<div class="rp-progress"><i style="width:' + Math.round(run.progress * 100) + '%"></i></div>' +
        '<ol class="rp-steps">' + STEPS.map(function (s, i) {
          return '<li class="' + (i < at ? "done" : i === at ? "on" : "") + '">' + esc(s) + "</li>";
        }).join("") + "</ol>" +
        '<p class="rp-note">解析期间可以继续操作资产库；完成后按钮会变成「解析结果」，点开逐项确认。</p>' +
        '<div class="rp-acts"><button type="button" class="btn" data-rp="cancel-run">取消解析</button><button type="button" class="btn purple" data-rp="close-setup">后台运行</button></div>';
      return;
    }
    var eps = scopeEps();
    var ok = eps.length && Object.keys(cfg.types).some(function (k) { return cfg.types[k]; });
    var mins = Math.max(1, Math.ceil(eps.length / 3));
    box.innerHTML =
      '<div class="rp-head"><div><h3>重新解析资产</h3><p>按最新剧本重新识别，结果先给你确认，不会直接覆盖资产库</p></div><button type="button" class="rp-x" data-rp="close-setup" aria-label="关闭">×</button></div>' +
      '<section class="rp-sec"><div class="rp-label">解析范围</div>' +
        '<div class="rp-seg"><button type="button" class="' + (cfg.scope === "eps" ? "on" : "") + '" data-rp="scope" data-v="eps">按集选择</button><button type="button" class="' + (cfg.scope === "all" ? "on" : "") + '" data-rp="scope" data-v="all">全剧 ' + TOTAL_EPS + " 集</button></div>" +
        (cfg.scope === "eps"
          ? '<div class="rp-eps">' + allEps().map(function (n) {
              return '<button type="button" class="' + (cfg.eps.indexOf(n) > -1 ? "on" : "") + '" data-rp="ep" data-v="' + n + '">' + n + "</button>";
            }).join("") + '</div><p class="rp-hint">可多选；单集解析只调整所选集的资产归属，不影响其他集</p>'
          : '<p class="rp-hint">全剧重新比对，所有集的资产归属都会重新计算</p>') +
      "</section>" +
      '<section class="rp-sec"><div class="rp-label">解析类型</div><div class="rp-types">' +
        typeBox("char", "角色", "含服装形象") + typeBox("scene", "场景", "含场景子图") + typeBox("prop", "道具", "") +
      "</div></section>" +
      '<section class="rp-sec"><div class="rp-label">补充要求<small>选填</small></div>' +
        '<textarea class="rp-textarea" data-rp-input="note" placeholder="例如：第 3 集新增的保镖统一按群演处理；贺总就是贺芷">' + esc(cfg.note) + "</textarea></section>" +
      '<ul class="rp-rules"><li>已生成的图片、绑定的音色不会被覆盖</li><li>不会自动删除资产，不再出现的只移出所选集</li><li>手动新增的资产不参与比对；Agent 解析的名称保持不变</li></ul>' +
      '<div class="rp-acts"><span class="rp-sum">' + (ok ? esc(scopeText(eps)) + " · " + esc(typeText(cfg.types)) + " · 预计 " + mins + " 分钟" : "请选择集数和类型") + '</span>' +
        '<button type="button" class="btn" data-rp="close-setup">取消</button><button type="button" class="btn purple" data-rp="start"' + (ok ? "" : " disabled") + ">开始解析</button></div>";
  }
  function typeBox(k, name, sub) {
    return '<label class="rp-type' + (cfg.types[k] ? " on" : "") + '"><input type="checkbox" data-rp-input="type" value="' + k + '"' + (cfg.types[k] ? " checked" : "") + "><b>" + name + "</b>" + (sub ? "<small>" + sub + "</small>" : "") + "</label>";
  }

  function start() {
    if (run && run.status === "ready") {
      ReplicaUI.toast("请先应用或放弃当前解析结果，再发起新的解析");
      openReview();
      return;
    }
    var eps = scopeEps();
    var types = Object.assign({}, cfg.types);
    run = {
      status: "running", progress: 0, scope: eps, types: types,
      scopeLabel: scopeText(eps), typeLabel: typeText(types),
      timer: 0, changes: [], startedAt: Date.now(), duration: DUR
    };
    paintEntry();
    paintSetup();
    persist();
    resumeTimer();
  }

  /* ---------- 弹窗：变更确认 ---------- */

  function openReview() {
    syncConflicts();
    maskEl("rp-review", "rp-sheet rp-review").hidden = false;
    paintReview();
  }
  function closeReview() { var el = $("rp-review"); if (el) el.hidden = true; }

  function paintReview() {
    var box = $("rp-review").firstChild;
    var counts = { add: 0, change: 0, gone: 0, dup: 0 };
    run.changes.forEach(function (c) { counts[c.kind === "look" ? "add" : c.kind] += 1; });
    var picked = run.changes.filter(function (c) { return c.on; }).length;
    var tabs = Object.keys(KINDS).filter(function (k) { return run.types[k]; });
    var rows = run.changes.filter(function (c) { return c.type === run.view; });
    var groups = [
      { title: "新增", kinds: ["add", "look"], tip: "采纳后加入资产库，状态为待生成" },
      { title: "可能重复", kinds: ["dup"], tip: "名称不同但可能是同一个资产；Agent 解析的名称不能改，只能合并或新建" },
      { title: "有变化", kinds: ["change"], tip: "采纳后更新描述；已生成的图片保留，卡片标记「已更新」可按需重新生成" },
      { title: "不再出现", kinds: ["gone"], tip: "采纳后只移出所选集，不删除资产；仍被分镜引用的默认不采纳" }
    ];
    box.innerHTML =
      '<div class="rp-head"><div><h3>确认解析变更</h3><p>' + esc(run.scopeLabel) + " · " + esc(run.typeLabel) + " · 只有勾选的变更会写入资产库</p></div>" +
        '<button type="button" class="rp-x" data-rp="close-review" aria-label="关闭">×</button></div>' +
      '<div class="rp-chips"><span class="add">新增 ' + counts.add + '</span><span class="dup">可能重复 ' + counts.dup + '</span><span class="change">有变化 ' + counts.change + '</span><span class="gone">不再出现 ' + counts.gone + "</span><span>无变化 " + run.unchanged + "</span></div>" +
      '<div class="rp-tabs">' + tabs.map(function (k) {
        var n = run.changes.filter(function (c) { return c.type === k; }).length;
        return '<button type="button" class="' + (run.view === k ? "on" : "") + '" data-rp="view" data-v="' + k + '">' + KINDS[k] + " <b>" + n + "</b></button>";
      }).join("") + "</div>" +
      '<div class="rp-list">' + (rows.length ? groups.map(function (g) {
        var items = rows.filter(function (c) { return g.kinds.indexOf(c.kind) > -1; });
        if (!items.length) return "";
        return '<section class="rp-group"><div class="rp-group-head"><b>' + g.title + "</b><small>" + g.tip + "</small></div>" + items.map(itemHtml).join("") + "</section>";
      }).join("") : '<p class="rp-empty">' + KINDS[run.view] + "没有变化</p>") + "</div>" +
      '<div class="rp-acts"><span class="rp-sum">已选 ' + picked + " / " + run.changes.length + ' 项</span>' +
        '<button type="button" class="btn" data-rp="all-on">全部采纳</button>' +
        '<button type="button" class="btn" data-rp="discard">放弃本次结果</button>' +
        '<button type="button" class="btn purple" data-rp="apply">应用变更</button></div>';
  }
  function itemHtml(c) {
    var k = CHANGE[c.kind];
    var thumb = c.image ? '<img src="' + esc(c.image) + '" alt="">' : '<span class="rp-thumb-empty">' + (c.type === "char" ? EMPTY_PERSON_ICON : EMPTY_IMAGE_ICON) + "</span>";
    var extra = "";
    if (c.kind === "dup" && c.target) {
      extra = '<div class="rp-choice"><button type="button" class="' + (c.choice === "merge" ? "on" : "") + '" data-rp="choice" data-k="' + c.key + '" data-v="merge">并入「' + esc(c.target.name) + '」</button><button type="button" class="' + (c.choice === "new" ? "on" : "") + '" data-rp="choice" data-k="' + c.key + '" data-v="new">作为新' + KINDS[c.type] + "</button></div>";
    }
    var badges = "";
    if (c.conflict) badges += '<em class="rp-ref rp-conflict">冲突</em>';
    if (c.deleted) badges += '<em class="rp-ref rp-deleted">资产已删除，应用时跳过</em>';
    return '<div class="rp-item' + (c.on ? " on" : "") + (c.conflict ? " is-conflict" : "") + (c.deleted ? " is-deleted" : "") + '">' +
        '<label class="rp-check"><input type="checkbox" data-rp-input="pick" value="' + c.key + '"' + (c.on ? " checked" : "") + (c.deleted ? " disabled" : "") + "></label>" +
        '<span class="rp-thumb">' + thumb + "</span>" +
        '<div class="rp-main"><div class="rp-item-top"><span class="rp-kind ' + k.cls + '">' + k.tag + "</span><b>" + esc(c.name) + "</b><small>" + esc(c.meta) + "</small>" +
          (c.refs ? '<em class="rp-ref">被 ' + c.refs + " 个分镜引用</em>" : "") + badges + "</div>" +
          c.detail.map(function (d) { return "<p>" + esc(d) + "</p>"; }).join("") + extra +
        "</div></div>";
  }

  /* ---------- 卡片标记 ---------- */

  window.reparseTagHtml = function (a) {
    if (!a.reparse) return "";
    var map = { "new": ["新解析", "new"], updated: ["已更新", "updated"], gone: ["未在剧本中出现", "gone"] };
    var t = map[a.reparse];
    return '<span class="tag asset-reparse is-' + t[1] + '" title="来自最近一次重新解析">' + t[0] + "</span>";
  };

  /* ---------- 交互 ---------- */

  document.addEventListener("click", function (e) {
    if (e.target.id === "rp-setup") { closeSetup(); return; }
    if (e.target.id === "rp-review") { closeReview(); return; }
    if (e.target.closest("#rp-entry")) { if (run && run.status === "running") { maskEl("rp-setup", "rp-sheet").hidden = false; paintSetup(); } else openSetup(); return; }
    var t = e.target.closest("[data-rp]");
    if (!t || t.disabled) return;
    var act = t.dataset.rp;
    if (act === "close-setup") { closeSetup(); return; }
    if (act === "scope") { cfg.scope = t.dataset.v; paintSetup(); return; }
    if (act === "ep") {
      var n = Number(t.dataset.v);
      var at = cfg.eps.indexOf(n);
      if (at > -1) cfg.eps.splice(at, 1); else cfg.eps.push(n);
      cfg.eps.sort(function (a, b) { return a - b; });
      paintSetup();
      return;
    }
    if (act === "start") { start(); return; }
    if (act === "cancel-run") { if (run && run.timer) clearInterval(run.timer); run = null; clearPersist(); paintEntry(); closeSetup(); ReplicaUI.toast("已取消重新解析，资产库没有变化"); return; }
    if (act === "close-review") { closeReview(); return; }
    if (act === "view") { run.view = t.dataset.v; paintReview(); return; }
    if (act === "choice") {
      var c = run.changes.find(function (x) { return x.key === t.dataset.k; });
      c.choice = t.dataset.v;
      c.on = true;
      persist();
      paintReview();
      return;
    }
    if (act === "all-on") { run.changes.forEach(function (x) { if (!x.deleted) x.on = true; }); persist(); paintReview(); return; }
    if (act === "discard") { run = null; clearPersist(); paintEntry(); closeReview(); ReplicaUI.toast("已放弃本次解析结果，资产库没有变化"); return; }
    if (act === "apply") apply();
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    var key = t.dataset && t.dataset.rpInput;
    if (key === "type") { cfg.types[t.value] = t.checked; paintSetup(); }
    if (key === "pick") {
      var c = run.changes.find(function (x) { return x.key === t.value; });
      if (c.deleted) { t.checked = false; return; }
      c.on = t.checked;
      persist();
      paintReview();
    }
  });
  document.addEventListener("input", function (e) {
    if (e.target.dataset && e.target.dataset.rpInput === "note") cfg.note = e.target.value;
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    var setup = $("rp-setup");
    var review = $("rp-review");
    if (review && !review.hidden) { closeReview(); e.stopImmediatePropagation(); return; }
    if (setup && !setup.hidden) { closeSetup(); e.stopImmediatePropagation(); }
  }, true);

  window.Reparse = {
    assetTouched: assetTouched,
    assetsDeleted: assetsDeleted,
    getRun: function () { return run; }
  };

  if (typeof deleteAssets === "function") {
    var _deleteAssets = deleteAssets;
    deleteAssets = function (keys) {
      var ids = [];
      keys.forEach(function (key) {
        var item = typeof assetByKey === "function" ? assetByKey(key) : null;
        if (item) ids.push(item.id);
      });
      var result = _deleteAssets(keys);
      assetsDeleted(ids);
      return result;
    };
  }
  if (typeof stashLookDraft === "function") {
    var _stashLookDraft = stashLookDraft;
    stashLookDraft = function () {
      var before = currentChar && currentChar.desc;
      var beforePrompt = editingLook && editingLook.prompt;
      _stashLookDraft();
      if (currentChar && editingLook && editingLook.prompt !== beforePrompt) assetTouched(currentChar);
      if (currentChar && currentChar.desc !== before) assetTouched(currentChar);
    };
  }
  if (typeof applyRewrite === "function") {
    var _applyRewrite = applyRewrite;
    applyRewrite = function () {
      _applyRewrite();
      if (currentChar) assetTouched(currentChar);
    };
  }
  var genLookBtn = document.getElementById("gen-look");
  if (genLookBtn && genLookBtn.onclick) {
    var _genLook = genLookBtn.onclick;
    genLookBtn.onclick = function (e) {
      var beforePrompt = editingLook && editingLook.prompt;
      var ret = _genLook.call(this, e);
      if (currentChar && editingLook && editingLook.prompt !== beforePrompt) assetTouched(currentChar);
      return ret;
    };
  }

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
