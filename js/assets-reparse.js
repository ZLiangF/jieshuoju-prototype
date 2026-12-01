/* 资产重新解析（单集 · 多版本）：每次重新解析一集生成一个新版本，所有版本都保留。
 * 用户选择任意版本与当前使用版本对比，整批替换；替换后仍可切回其他版本（含初始解析）。
 * 不删除资产，不覆盖已生成的图片和音色，已有资产名称和 ID 不变，手动新增的资产不参与；之前没有的资产标记 NEW。
 * 空集：自动重试 3 次仍未解析出资产的集，在集数筛选和资产列表中提示；可批量重新解析，结果直接写入资产库（作为 V1），不经过版本对比。
 */
(function () {
  var KINDS = { char: "角色", scene: "场景", prop: "道具" };
  var STEPS = ["读取剧本", "识别角色与服装形象", "识别场景", "识别道具", "与现有资产比对"];
  var COST = 20;
  var STORE = "replica.reparse.v3";
  var DUR = 3200;

  [
    { id: "ep16", no: 16, title: "第16集：萧铭回乡祭母", roles: 0, scenes: 0, props: 0, shots: 0, status: "parse" },
    { id: "ep17", no: 17, title: "第17集：贺芷独自赴约", roles: 0, scenes: 0, props: 0, shots: 0, status: "parse" }
  ].forEach(function (ep) {
    if (!D.episodes.some(function (e) { return e.no === ep.no; })) D.episodes.push(ep);
  });
  var emptyFlags = { 16: true, 17: true };
  var vstate = { eps: {}, unseen: null };

  var cfg = { ep: 1 };
  var run = null;
  var view = { ep: 0, sel: 0, tab: "char" };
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
  function parsed(type) { return listOf(type).filter(function (a) { return a.source !== "manual"; }); }
  function byName(list, name) { return list.find(function (a) { return a.name === name; }); }
  function inEp(a, ep) { return (a.eps || []).indexOf(ep) > -1; }
  function findById(id) {
    if (!id) return null;
    var lists = [D.characters, D.scenes, D.props];
    for (var i = 0; i < lists.length; i++) {
      for (var j = 0; j < lists[i].length; j++) if (lists[i][j].id === id) return lists[i][j];
    }
    return null;
  }
  function refCount(id) { return String(id || "").length % 3; }
  function allEps() { return D.episodes.map(function (ep) { return ep.no; }); }
  function clock() { var d = new Date(); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); }
  function lookEps(look) { return String(look.eps || "").split(/[,，]/).map(Number).filter(Boolean); }

  /* ---------- 空集 ---------- */

  function isEmptyEp(n) {
    if (!emptyFlags[n]) return false;
    return ![D.characters, D.scenes, D.props].some(function (list) { return list.some(function (a) { return inEp(a, n); }); });
  }
  function emptyEps() { return allEps().filter(isEmptyEp); }
  function epsLabel(list) { return list.map(function (n) { return "第" + n + "集"; }).join("、"); }

  var WARN_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1.8 12.6 11.6H1.4Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M7 5.4v3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="7" cy="10" r=".65" fill="currentColor"/></svg>';
  var LAYER_ICON = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1.8 12.4 4.6 7 7.4 1.6 4.6Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="m1.6 7.2 5.4 2.8 5.4-2.8M1.6 9.6 7 12.4l5.4-2.8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';

  function emptyPanelHtml(n) {
    return '<div class="rp-empty-ep">' +
      '<span class="rp-empty-ep-icon">' + WARN_ICON + "</span>" +
      "<h3>第" + n + "集未解析出资产</h3>" +
      "<p>已自动重试 3 次仍未识别到角色、场景或道具。<br>重新解析的结果会直接写入资产库，也可以手动添加资产。</p>" +
      '<div class="rp-empty-ep-acts"><button type="button" class="btn purple" data-rp="reparse-empty" data-v="' + n + '"' + (run ? " disabled" : "") + ">重新解析本集</button>" +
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
      note.innerHTML = WARN_ICON + "<span>" + epsLabel(list) + "未解析出资产（已自动重试 3 次）</span>" +
        '<button type="button" data-rp="reparse-empty" data-v="' + list.join(",") + '"' + (run ? " disabled" : "") + ">" +
          (busy ? "空集解析中 " + Math.round(run.progress * 100) + "%" : list.length > 1 ? "全部重新解析（" + list.length + " 集）" : "重新解析第" + list[0] + "集") + "</button>";
    }
    var bar = barEl("rp-version-bar", "rp-version-bar");
    var ep = episodeFilterNumbers.length === 1 ? episodeFilterNumbers[0] : 0;
    var vs = ep && versionsOf(ep);
    bar.hidden = !(vs && vs.list.length > 1);
    if (!bar.hidden) {
      bar.innerHTML = LAYER_ICON + "<span>第" + ep + "集当前使用 <b>" + verName(vs, vs.using) + "</b>，共 " + vs.list.length + " 个解析版本</span>" +
        '<button type="button" data-rp="versions" data-v="' + ep + '">版本记录</button>';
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

  /* ---------- 版本 ---------- */

  function versionsOf(ep) { return vstate.eps[ep] || null; }
  function verOf(vs, no) { return vs.list.find(function (v) { return v.no === no; }); }
  function verName(vs, no) { var v = verOf(vs, no); return v ? "V" + v.no + (v.no === 1 ? " 初始解析" : "") : ""; }
  function keyOf(e) { return e.type + (e.look ? ":look:" : ":") + e.name; }

  function snapshot(ep) {
    var out = [];
    Object.keys(KINDS).forEach(function (type) {
      parsed(type).forEach(function (a) {
        if (inEp(a, ep)) out.push({ type: type, name: a.name, id: a.id, image: a.image || "" });
      });
    });
    D.characters.forEach(function (c) {
      (c.looksList || []).forEach(function (look) {
        if (look.reparse === "new" && lookEps(look).indexOf(ep) > -1) out.push({ type: "char", look: true, name: look.name, id: look.id, parentId: c.id, image: "" });
      });
    });
    return out;
  }
  function ensureVersions(ep) {
    if (!vstate.eps[ep]) {
      vstate.eps[ep] = { using: 1, list: [{ no: 1, at: "创建项目时", entries: snapshot(ep) }] };
    }
    return vstate.eps[ep];
  }

  /* 模拟解析：每次结果略有不同，用来演示多个版本之间的差异 */
  var POOLS = [
    [{ type: "char", name: "贺家保镖", role: "群演", desc: "贺芷身边的保镖，黑色西装、耳麦，沉默寡言" }, { type: "scene", name: "贺家书房", desc: "夜 · 内" }, { type: "prop", name: "银色手镯", desc: "萧母遗物，细链银镯" }, { look: true }],
    [{ type: "char", name: "贺家司机", role: "群演", desc: "贺家专职司机，寡言，常在车旁等候" }, { type: "scene", name: "贺家书房", desc: "夜 · 内" }, { type: "prop", name: "录音笔", desc: "萧铭暗中录下谈话用的黑色录音笔" }],
    [{ type: "char", name: "贺家保镖", role: "群演", desc: "贺芷身边的保镖，黑色西装、耳麦，沉默寡言" }, { type: "char", name: "贺家司机", role: "群演", desc: "贺家专职司机，寡言，常在车旁等候" }, { type: "prop", name: "银色手镯", desc: "萧母遗物，细链银镯" }, { look: true }]
  ];
  var EMPTY_RESULTS = {
    16: [{ type: "char", name: "萧铭" }, { type: "char", name: "贺芷" }, { type: "char", name: "萧母", role: "配角", desc: "萧铭已故的母亲，回忆中出现，朴素慈祥" }, { type: "scene", name: "萧家老宅", desc: "日 · 外" }, { type: "prop", name: "银色手镯", desc: "萧母遗物，细链银镯" }],
    17: [{ type: "char", name: "贺芷" }, { type: "char", name: "神秘男子", role: "配角", desc: "约贺芷见面的陌生男子，戴鸭舌帽，看不清脸" }, { type: "scene", name: "江边咖啡馆", desc: "夜 · 内" }, { type: "prop", name: "牛皮纸信封", desc: "装着旧照片的牛皮纸信封" }]
  };

  function poolEntries(pool) {
    return pool.map(function (p) {
      var hit = byName(listOf(p.type), p.name);
      if (hit && hit.source === "manual") return null;
      return { type: p.type, name: p.name, id: hit ? hit.id : null, image: hit ? hit.image || "" : "", data: { role: p.role, desc: p.desc || "" } };
    }).filter(Boolean);
  }

  function buildVersion(ep, no) {
    var base = snapshot(ep);
    var pool = POOLS[(no - 2) % POOLS.length];
    var entries = [];
    Object.keys(KINDS).forEach(function (type) {
      var cur = base.filter(function (e) { return e.type === type && !e.look; });
      var drop = null;
      if (cur.length > 1) {
        var cands = cur.filter(function (e) { var a = findById(e.id); return !(a && a.role === "主角"); });
        drop = cands.length ? cands[(no + cands.length - 2) % cands.length] : null;
      }
      cur.forEach(function (e) { if (e !== drop) entries.push(Object.assign({}, e)); });
    });
    pool.forEach(function (p) {
      if (p.look) {
        var xm = byName(D.characters, "萧铭");
        if (!xm || !inEp(xm, ep)) return;
        var old = byName(xm.looksList || [], "萧铭-白色运动外套");
        entries.push({ type: "char", look: true, name: "萧铭-白色运动外套", id: old ? old.id : null, parentId: xm.id, data: { prompt: "萧铭换上白色运动外套出门" } });
        return;
      }
      if (entries.some(function (e) { return keyOf(e) === keyOf(p); })) return;
      var hit = byName(listOf(p.type), p.name);
      if (hit && hit.source === "manual") return;
      entries.push({ type: p.type, name: p.name, id: hit ? hit.id : null, image: hit ? hit.image || "" : "", data: { role: p.role, desc: p.desc || "" } });
    });
    return { no: no, at: clock(), entries: entries };
  }

  function diff(curEntries, verEntries) {
    var curKeys = {};
    var verKeys = {};
    curEntries.forEach(function (e) { curKeys[keyOf(e)] = true; });
    verEntries.forEach(function (e) { verKeys[keyOf(e)] = true; });
    var res = { cur: [], next: [], add: 0, keep: 0, out: 0 };
    curEntries.forEach(function (e) {
      var stay = !!verKeys[keyOf(e)];
      res.cur.push({ e: e, state: stay ? "keep" : "out" });
      if (!stay) res.out += 1;
    });
    verEntries.forEach(function (e) {
      var state;
      if (curKeys[keyOf(e)]) state = "keep";
      else if (e.id && (findById(e.id) || e.look)) state = "join";
      else if (!e.look && byName(parsed(e.type), e.name)) state = "join";
      else state = "new";
      if (e.id && !e.look && !findById(e.id)) state = "deleted";
      res.next.push({ e: e, state: state });
      if (state === "keep" || state === "join") res.keep += 1;
      else if (state === "new") res.add += 1;
    });
    return res;
  }

  /* ---------- 切换版本（整批替换） ---------- */

  function writeVersion(ep, no) {
    var vs = versionsOf(ep);
    var ver = verOf(vs, no);
    var target = {};
    var created = 0;
    var moved = 0;
    var skipped = 0;
    ver.entries.forEach(function (e) {
      target[keyOf(e)] = true;
      if (e.look) {
        var parent = findById(e.parentId);
        if (!parent) { skipped += 1; return; }
        var look = byName(parent.looksList || [], e.name);
        if (!look) {
          look = { id: "rp-" + (++seq), parentId: (parent.looksList[0] || {}).id, name: e.name, eps: String(ep), image: "", prompt: e.data && e.data.prompt || "", reparse: "new" };
          parent.looksList.push(look);
          parent.looks = (parent.looks || 0) + 1;
          created += 1;
        } else if (lookEps(look).indexOf(ep) < 0) {
          look.eps = lookEps(look).concat(ep).sort(function (a, b) { return a - b; }).join(",");
        }
        e.id = look.id;
        return;
      }
      var item = findById(e.id) || (!e.id ? byName(parsed(e.type), e.name) : null);
      if (e.id && !item) { skipped += 1; return; }
      if (!item) {
        item = { id: "rp-" + (++seq), name: e.name, desc: e.data && e.data.desc || "", status: "pending", eps: [ep], image: "", reparse: "new" };
        if (e.type === "char") {
          item.role = e.data && e.data.role || "配角";
          item.looks = 1;
          item.looksList = [{ id: "main", name: e.name + "-默认形象", eps: String(ep), image: "", prompt: item.desc }];
        }
        listOf(e.type).push(item);
        created += 1;
      } else if (!inEp(item, ep)) {
        item.eps.push(ep);
        item.eps.sort(function (a, b) { return a - b; });
        if (item.reparse === "gone") delete item.reparse;
      }
      e.id = item.id;
    });
    snapshot(ep).forEach(function (e) {
      if (target[keyOf(e)]) return;
      moved += 1;
      if (e.look) {
        var parent = findById(e.parentId);
        var look = parent && byName(parent.looksList || [], e.name);
        if (look) look.eps = lookEps(look).filter(function (n) { return n !== ep; }).join(",");
        return;
      }
      var item = findById(e.id);
      item.eps = item.eps.filter(function (n) { return n !== ep; });
      if (!item.eps.length) item.reparse = "gone";
    });
    vs.using = no;
    if (ver.entries.length) delete emptyFlags[ep];
    return { created: created, moved: moved, skipped: skipped };
  }
  function refreshLibrary() {
    paintEntry();
    paintEpisodeFilter();
    render();
    if (typeof syncGenButton === "function") syncGenButton();
    if (typeof renderReadyBanner === "function") renderReadyBanner();
  }
  function applyVersion(ep, no) {
    var r = writeVersion(ep, no);
    closeVersions();
    refreshLibrary();
    var msg = "第" + ep + "集已切换到 " + verName(versionsOf(ep), no) + (r.created ? "，新增 " + r.created + " 项待生成" : "") + (r.moved ? "，" + r.moved + " 项移出本集" : "");
    if (r.skipped) msg += "，跳过 " + r.skipped + " 项已删除资产";
    ReplicaUI.toast(msg);
  }

  /* 空集：解析结果直接写入资产库并作为 V1，不经过版本对比；可多集一起解析 */
  function writeEmptyResults(eps) {
    var total = 0;
    var still = [];
    eps.forEach(function (ep) {
      var entries = poolEntries(EMPTY_RESULTS[ep] || []);
      if (!entries.length) { still.push(ep); return; }
      vstate.eps[ep] = { using: 0, list: [{ no: 1, at: clock(), entries: entries }] };
      writeVersion(ep, 1);
      total += entries.length;
    });
    refreshLibrary();
    var done = eps.filter(function (n) { return still.indexOf(n) < 0; });
    var msg = done.length ? epsLabel(done) + "重新解析完成，已写入 " + total + " 项资产" : "";
    if (still.length) msg += (msg ? "；" : "") + epsLabel(still) + "仍未解析出资产";
    ReplicaUI.toast(msg);
  }

  /* ---------- 解析任务 ---------- */

  function persistRun() {
    if (!run) { try { sessionStorage.removeItem(STORE); } catch (e) {} return; }
    saveJson(STORE, { status: run.status, kind: run.kind, eps: run.eps, progress: run.progress, ep: run.ep, startedAt: run.startedAt, duration: run.duration });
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
      if ($("rp-setup") && !$("rp-setup").hidden) paintSetup();
      if (run.progress >= 1) finishRun();
    }, 120);
  }
  function finishRun() {
    if (!run) return;
    if (run.timer) clearInterval(run.timer);
    if (run.kind === "empty") {
      var eps = run.eps;
      run = null;
      persistRun();
      closeSetup();
      writeEmptyResults(eps);
      return;
    }
    var ep = run.ep;
    var vs = ensureVersions(ep);
    var no = vs.list[vs.list.length - 1].no + 1;
    vs.list.push(buildVersion(ep, no));
    vstate.unseen = { ep: ep, no: no };
    run = null;
    persistRun();
    var visible = $("rp-setup") && !$("rp-setup").hidden;
    closeSetup();
    paintEntry();
    render();
    if (visible) openVersions(ep, no);
    else ReplicaUI.toast("第" + ep + "集 V" + no + " 已生成，点「第" + ep + "集 V" + no + " 待查看」对比");
  }
  function restore() {
    var data = loadJson(STORE, null);
    if (!data || data.status !== "running") return;
    run = { status: "running", kind: data.kind || "single", eps: data.eps || [data.ep], progress: data.progress || 0, ep: data.ep, startedAt: data.startedAt, duration: data.duration || DUR, timer: 0 };
    if (Date.now() - run.startedAt >= run.duration) finishRun();
    else { resumeTimer(); ReplicaUI.toast("已恢复后台解析任务：" + epsLabel(run.eps)); }
  }

  /* ---------- 入口按钮 ---------- */

  var ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.46-3.54" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M11.8 2.2v2.6H9.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function paintEntry() {
    var btn = $("rp-entry");
    if (!btn) return;
    var un = vstate.unseen;
    btn.classList.toggle("is-running", !!run);
    btn.classList.toggle("is-ready", !run && !!un);
    var who = run ? (run.kind === "empty" ? (run.eps.length > 1 ? run.eps.length + " 个空集" : "第" + run.eps[0] + "集") : "第" + run.ep + "集") : "";
    btn.innerHTML = ICON + "<span>" + (run ? who + "解析中 " + Math.round(run.progress * 100) + "%" : un ? "第" + un.ep + "集 V" + un.no + " 待查看" : "重新解析") + "</span>";
    btn.title = run ? "正在重新解析" + epsLabel(run.eps) + "，点击查看进度" : un ? "第" + un.ep + "集已生成新版本，点击对比" : "按最新剧本重新解析某一集的角色、场景、道具";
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
  function openSetup(ep) {
    if (!run) cfg.ep = ep || (episodeFilterNumbers.length ? episodeFilterNumbers[0] : 1);
    maskEl("rp-setup", "rp-sheet").hidden = false;
    paintSetup();
  }
  function closeSetup() { var el = $("rp-setup"); if (el) el.hidden = true; }

  function paintSetup() {
    var box = $("rp-setup").firstChild;
    if (run) {
      var at = Math.min(STEPS.length - 1, Math.floor(run.progress * STEPS.length));
      var isEmpty = run.kind === "empty";
      box.innerHTML =
        '<div class="rp-head"><div><h3>正在重新解析' + epsLabel(run.eps) + "</h3><p>" + (isEmpty ? "空集 · 结果直接写入资产库" : "角色、场景、道具 · 已扣 " + COST + " 积分") + '</p></div><button type="button" class="rp-x" data-rp="close-setup" aria-label="关闭">×</button></div>' +
        '<div class="rp-progress"><i style="width:' + Math.round(run.progress * 100) + '%"></i></div>' +
        '<ol class="rp-steps">' + STEPS.map(function (s, i) {
          return '<li class="' + (i < at ? "done" : i === at ? "on" : "") + '">' + esc(s) + "</li>";
        }).join("") + "</ol>" +
        '<p class="rp-note">' + (isEmpty
          ? "解析期间可以继续操作资产库；完成后结果直接写入资产库（作为本集 V1），不需要对比切换。"
          : "解析期间可以继续操作资产库；完成后生成一个新版本，不会直接改动资产库，可对比后再决定是否切换。取消解析会退回积分。") + "</p>" +
        '<div class="rp-acts"><button type="button" class="btn" data-rp="cancel-run">取消解析</button><button type="button" class="btn purple" data-rp="close-setup">后台运行</button></div>';
      return;
    }
    var empty = isEmptyEp(cfg.ep);
    var vs = versionsOf(cfg.ep);
    box.innerHTML =
      '<div class="rp-head"><div><h3>重新解析</h3><p>按最新剧本重新解析一集，生成一个新版本；对比后再决定是否切换</p></div><button type="button" class="rp-x" data-rp="close-setup" aria-label="关闭">×</button></div>' +
      '<section class="rp-sec"><div class="rp-label">选择集数<small>单选</small></div>' +
        '<div class="rp-eps">' + allEps().map(function (n) {
          var warn = isEmptyEp(n);
          var v = versionsOf(n);
          var many = v && v.list.length > 1;
          return '<button type="button" class="' + (cfg.ep === n ? "on" : "") + (warn ? " is-empty" : "") + '" data-rp="ep" data-v="' + n + '"' +
            (warn ? ' title="本集未解析出资产"' : many ? ' title="已有 ' + v.list.length + ' 个版本"' : "") + ">" + n + (warn ? "<i></i>" : "") + (many ? "<sup>" + v.list.length + "</sup>" : "") + "</button>";
        }).join("") + "</div>" +
        (empty
          ? '<p class="rp-hint is-warn">第' + cfg.ep + "集是空集：解析结果直接写入资产库，不生成对比版本</p>"
          : '<p class="rp-hint">将对第' + cfg.ep + "集的角色（含服装形象）、场景、道具整批重新解析</p>") +
      "</section>" +
      (vs && vs.list.length > 1
        ? '<div class="rp-ver-info">' + LAYER_ICON + "<span>第" + cfg.ep + "集已有 " + vs.list.length + " 个版本，当前使用 <b>" + verName(vs, vs.using) + "</b>" +
'</span><button type="button" data-rp="versions" data-v="' + cfg.ep + '">版本记录</button></div>'
        : "") +
      (empty
        ? '<ul class="rp-rules"><li>解析结果直接写入资产库，作为第' + cfg.ep + "集的 V1</li><li>之后再重新解析本集，会生成新版本供对比切换</li><li>多个空集可在资产库提示条「全部重新解析」一起解析</li></ul>" +
          '<div class="rp-acts"><span class="rp-sum">第' + cfg.ep + "集 · 空集重新解析</span>"
        : '<ul class="rp-rules"><li>解析结果作为新版本保存，不会直接改动资产库</li><li>切换版本时，已生成的图片、绑定的音色保留；不删除资产，只调整本集归属</li><li>手动上传的资产不受影响；只影响第' + cfg.ep + "集，其他集不变</li></ul>" +
          '<div class="rp-acts"><span class="rp-sum">第' + cfg.ep + '集 · 消耗 <b class="rp-cost">' + COST + " 积分</b></span>") +
        '<button type="button" class="btn" data-rp="close-setup">取消</button><button type="button" class="btn purple" data-rp="' + (empty ? "reparse-empty" : "start") + '" data-v="' + cfg.ep + '">开始解析</button></div>';
  }

  function start() {
    ensureVersions(cfg.ep);
    run = { status: "running", kind: "single", eps: [cfg.ep], progress: 0, ep: cfg.ep, timer: 0, startedAt: Date.now(), duration: DUR };
    paintEntry();
    paintSetup();
    persistRun();
    resumeTimer();
    ReplicaUI.toast("已扣除 " + COST + " 积分，开始重新解析第" + cfg.ep + "集");
  }
  function startEmpty(eps) {
    eps = eps.filter(isEmptyEp);
    if (run || !eps.length) return;
    run = { status: "running", kind: "empty", eps: eps, progress: 0, ep: eps[0], timer: 0, startedAt: Date.now(), duration: DUR };
    closeSetup();
    paintEntry();
    paintNotices();
    persistRun();
    resumeTimer();
    ReplicaUI.toast("开始重新解析" + epsLabel(eps) + "，完成后直接写入资产库");
  }

  /* ---------- 弹窗：版本记录与对比 ---------- */

  function openVersions(ep, no) {
    var vs = ensureVersions(ep);
    view.ep = ep;
    view.sel = no || (vs.list[vs.list.length - 1].no === vs.using && vs.list.length > 1 ? vs.list[vs.list.length - 2].no : vs.list[vs.list.length - 1].no);
    view.tab = "char";
    view.confirmDel = 0;
    if (vstate.unseen && vstate.unseen.ep === ep) { vstate.unseen = null; paintEntry(); }
    closeSetup();
    maskEl("rp-review", "rp-sheet rp-review").hidden = false;
    paintVersions();
  }
  function closeVersions() { var el = $("rp-review"); if (el) el.hidden = true; }
  function deleteVersion(ep, no) {
    var vs = versionsOf(ep);
    if (!vs || no === vs.using) return;
    vs.list = vs.list.filter(function (v) { return v.no !== no; });
    if (vstate.unseen && vstate.unseen.ep === ep && vstate.unseen.no === no) { vstate.unseen = null; paintEntry(); }
    var others = vs.list.filter(function (v) { return v.no !== vs.using; });
    view.sel = others.length ? others[others.length - 1].no : vs.using;
    view.confirmDel = 0;
    paintVersions();
    paintNotices();
    ReplicaUI.toast("已删除第" + ep + "集 V" + no + "，资产库没有变化");
  }

  function paintVersions() {
    var box = $("rp-review").firstChild;
    var ep = view.ep;
    var vs = versionsOf(ep);
    var sel = verOf(vs, view.sel) || verOf(vs, vs.using);
    var cur = snapshot(ep);
    var same = sel.no === vs.using;
    var d = diff(cur, sel.entries);
    var latest = vs.list[vs.list.length - 1].no;
    var curRows = d.cur.filter(function (r) { return r.e.type === view.tab; });
    var nextRows = d.next.filter(function (r) { return r.e.type === view.tab; });
    box.innerHTML =
      '<div class="rp-head"><div><h3>第' + ep + "集 · 版本记录</h3><p>共 " + vs.list.length + " 个版本，当前使用 " + verName(vs, vs.using) + "。选择一个版本与当前对比，可整批切换；切换后仍可切回其他版本</p></div>" +
        '<button type="button" class="rp-x" data-rp="close-review" aria-label="关闭">×</button></div>' +
      '<div class="rp-vers">' + vs.list.map(function (v) {
        var dd = diff(cur, v.entries);
        var meta = v.no === vs.using ? "使用中" : v.no === 1 ? v.at : v.at + (dd.add || dd.out ? " · +" + dd.add + " / −" + dd.out : " · 无差异");
        return '<button type="button" class="rp-ver' + (v.no === sel.no ? " on" : "") + (v.no === vs.using ? " is-using" : "") + '" data-rp="pick-ver" data-v="' + v.no + '">' +
          "<b>V" + v.no + (v.no === 1 ? " 初始解析" : "") + (v.no === latest && v.no !== 1 ? '<i class="rp-latest">最新</i>' : "") + "</b><small>" + esc(meta) + "</small></button>";
      }).join("") + "</div>" +
      (same
        ? '<p class="rp-same">' + verName(vs, sel.no) + " 是第" + ep + "集当前使用的版本。选择上方其他版本进行对比和切换</p>"
        : '<div class="rp-chips"><span class="add">新增 ' + d.add + '</span><span>保留 ' + d.keep + '</span><span class="gone">移出本集 ' + d.out + "</span></div>") +
      '<div class="rp-tabs">' + Object.keys(KINDS).map(function (k) {
        var a = d.cur.filter(function (r) { return r.e.type === k; }).length;
        var b = d.next.filter(function (r) { return r.e.type === k; }).length;
        return '<button type="button" class="' + (view.tab === k ? "on" : "") + '" data-rp="view" data-v="' + k + '">' + KINDS[k] + " <b>" + (same ? a : a + " → " + b) + "</b></button>";
      }).join("") + "</div>" +
      '<div class="rp-versions' + (same ? " is-single" : "") + '">' +
        columnHtml("当前使用 · " + verName(vs, vs.using), curRows, "cur", "当前没有" + KINDS[view.tab] + (cur.length ? "" : "（本集未解析出资产）")) +
        (same ? "" : '<span class="rp-version-arrow" aria-hidden="true">→</span>' +
          columnHtml(verName(vs, sel.no) + " · " + sel.at, nextRows, "next", "该版本没有解析出" + KINDS[view.tab], true)) +
      "</div>" +
      '<div class="rp-acts"><span class="rp-sum">' + (same ? "第" + ep + "集共 " + cur.length + " 项资产；使用中的版本不能删除" : "切换后第" + ep + "集共 " + sel.entries.length + " 项资产；移出本集的资产不会被删除") + "</span>" +
        (same ? "" : '<button type="button" class="btn rp-del' + (view.confirmDel === sel.no ? " is-confirm" : "") + '" data-rp="del-ver" data-v="' + sel.no + '">' + (view.confirmDel === sel.no ? "确认删除 V" + sel.no + "？" : "删除此版本") + "</button>") +
        '<button type="button" class="btn" data-rp="close-review">' + (same ? "关闭" : "暂不切换") + "</button>" +
        (same ? "" : '<button type="button" class="btn purple" data-rp="apply-ver" data-v="' + sel.no + '">切换到 ' + verName(vs, sel.no) + "</button>") + "</div>";
  }
  function columnHtml(title, rows, side, emptyText, accent) {
    return '<section class="rp-version' + (accent ? " is-next" : "") + '"><div class="rp-version-head"><b>' + esc(title) + "</b><small>" + rows.length + " 项</small></div>" +
      '<div class="rp-version-list">' + (rows.length ? rows.map(function (r) { return rowHtml(r, side); }).join("") : '<p class="rp-empty">' + esc(emptyText) + "</p>") + "</div></section>";
  }
  function thumbHtml(e) {
    var item = !e.look && findById(e.id);
    var img = item ? item.image : e.image;
    return img ? '<img src="' + esc(img) + '" alt="">' : '<span class="rp-thumb-empty">' + (e.type === "char" ? EMPTY_PERSON_ICON : EMPTY_IMAGE_ICON) + "</span>";
  }
  function rowHtml(r, side) {
    var e = r.e;
    var tag = "";
    var note = "";
    var refs = refCount(e.id);
    if (side === "cur") {
      if (r.state === "out") { tag = '<span class="rp-tag is-out">切换后移出</span>'; note = refs ? "被 " + refs + " 个分镜引用，资产保留" : "资产保留，只解除与本集的关联"; }
      else { tag = '<span class="rp-tag">保留</span>'; note = e.look ? "子形象" : "图片和音色不变"; }
    } else if (r.state === "new") {
      tag = '<span class="rp-new">NEW</span>'; note = e.look ? "新服装形象，切换后待生成" : (e.data && e.data.role ? e.data.role + " · " : "") + (e.data && e.data.desc || "切换后待生成");
    } else if (r.state === "join") {
      tag = '<span class="rp-tag is-join">新关联本集</span>'; note = "已有资产，图片和音色不变";
    } else if (r.state === "deleted") {
      tag = '<span class="rp-tag is-out">已删除</span>'; note = "资产已被删除，切换时跳过";
    } else {
      tag = '<span class="rp-tag">保留</span>'; note = "图片和音色不变";
    }
    var cls = r.state === "out" ? " is-out" : side === "next" && r.state === "new" ? " is-new" : r.state === "deleted" ? " is-deleted" : "";
    return '<div class="rp-row' + cls + '"><span class="rp-thumb">' + thumbHtml(e) + "</span>" +
      '<div class="rp-main"><div class="rp-item-top"><b>' + esc(e.name) + "</b>" + tag + "</div><small>" + esc(note) + "</small></div></div>";
  }

  /* ---------- 卡片标记 ---------- */

  window.reparseTagHtml = function (a) {
    if (!a.reparse) return "";
    var map = { "new": ["NEW", "new", "重新解析后新增的资产"], gone: ["未在剧本中出现", "gone", "所有出场集数都已移除"] };
    var t = map[a.reparse];
    return t ? '<span class="tag asset-reparse is-' + t[1] + '" title="' + t[2] + '">' + t[0] + "</span>" : "";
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

  document.addEventListener("click", function (e) {
    if (e.target.id === "rp-setup") { closeSetup(); return; }
    if (e.target.id === "rp-review") { closeVersions(); return; }
    if (e.target.closest("#rp-entry")) {
      if (!run && vstate.unseen) openVersions(vstate.unseen.ep, vstate.unseen.no);
      else openSetup();
      return;
    }
    var t = e.target.closest("[data-rp]");
    if (!t || t.disabled) return;
    var act = t.dataset.rp;
    if (act === "reparse-ep") { openSetup(Number(t.dataset.v)); return; }
    if (act === "reparse-empty") { startEmpty(String(t.dataset.v).split(",").map(Number)); return; }
    if (act === "versions") { openVersions(Number(t.dataset.v)); return; }
    if (act === "upload") { $("upload-asset").click(); return; }
    if (act === "close-setup") { closeSetup(); return; }
    if (act === "ep") { cfg.ep = Number(t.dataset.v); paintSetup(); return; }
    if (act === "start") { start(); return; }
    if (act === "cancel-run") {
      if (run && run.timer) clearInterval(run.timer);
      var wasEmpty = run && run.kind === "empty";
      run = null; persistRun(); paintEntry(); paintNotices(); closeSetup();
      ReplicaUI.toast(wasEmpty ? "已取消空集重新解析，资产库没有变化" : "已取消重新解析，" + COST + " 积分已退回，资产库没有变化");
      return;
    }
    if (act === "close-review") { closeVersions(); return; }
    if (act === "pick-ver") { view.sel = Number(t.dataset.v); view.confirmDel = 0; paintVersions(); return; }
    if (act === "del-ver") {
      var no = Number(t.dataset.v);
      if (view.confirmDel !== no) { view.confirmDel = no; paintVersions(); return; }
      deleteVersion(view.ep, no);
      return;
    }
    if (act === "view") { view.tab = t.dataset.v; paintVersions(); return; }
    if (act === "apply-ver") applyVersion(view.ep, Number(t.dataset.v));
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    var setup = $("rp-setup");
    var review = $("rp-review");
    if (review && !review.hidden) { closeVersions(); e.stopImmediatePropagation(); return; }
    if (setup && !setup.hidden) { closeSetup(); e.stopImmediatePropagation(); }
  }, true);

  window.Reparse = {
    getRun: function () { return run; },
    versionsOf: versionsOf,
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
