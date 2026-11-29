/* 白模预演（WAND-Vega-Previs-1.0）独立弹窗：
 * - 左：本片段的白模版本树（缩进 = 基于哪个版本改出来），每个版本记下所用的提示词版本
 * - 中：播放白模；描述修改生成新版本；参考生成成片；引用到片段
 * - 右：档位、提示词（每次修改都存为 P1、P2… 可查看和载入）、参考图、Blender 工程
 * 白模不进视频时间轴，只出现在资产库「白模」里，可拖到编辑区作为参考视频
 */
(function () {
  var B = window.WorkspaceBridge;
  if (!B) return;

  var TIERS = {
    flash: { name: "Flash", eta: "3–5 分钟", blender: true },
    pro: { name: "Pro", eta: "5–10 分钟", blender: true },
    lite: { name: "Lite", eta: "约 2 分钟", blender: false }
  };
  var COLOR_NAMES = {
    "#f5b83d": "亮黄", "#ff6f91": "粉红", "#4fc3f7": "天蓝", "#8bd17c": "草绿",
    "#c792ea": "浅紫", "#ff9f5a": "橙色", "#5ad1c8": "青绿"
  };
  var MAX_REFS = 6;
  var MAX_DUR = 60;
  var MIN_SEG = 1;
  var EDIT_RATE = 0.6;
  var APPENDIX = "请以参考视频1作为主体站位、整体位移路径、进出场、机位、运镜、切镜和位移时序的参考，画面内容按文字描述重新生成。参考视频里的简化占位体只表示位置与体量，成片里每一个都重建为完整真人；参考视频不提供身体动作、姿态或表演。最终画面是全新的真实影像，不是把参考视频重新上色，也不是视频编辑。画面里不出现任何圆柱、胶囊、圆点、色块、木棍、占位标记或白模材质。";
  var CUBE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8 13.6 5v6L8 14.2 2.4 11V5Z M2.4 5 8 8.2 13.6 5 M8 8.2v6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
  var CAMERA = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5.5h2.2l1-1.6h4.6l1 1.6h2.2v6.8h-11z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><circle cx="8" cy="8.7" r="2.1" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';

  var cfgs = {};
  var prompts = {};
  var sheets = {};
  var ui = { open: false, shotId: null, sel: null, job: null, playing: false, playFrom: 0, raf: 0, seg: 0, lastShot: null, plist: false, viewPrompt: null, sheetVer: null, sheetShot: null, historyOpen: false, expanded: {} };

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function toast(msg) { ReplicaUI.toast(msg); }
  function pad(n) { return n < 10 ? "0" + n : String(n); }
  function fmt(n) { return String(Math.round(n * 10) / 10); }
  function colorName(hex) { return COLOR_NAMES[String(hex).toLowerCase()] || "彩色"; }
  function shotById(id) { return B.shots().find(function (s) { return s.id === id; }); }
  function tierModel(tier) { return B.models().find(function (m) { return m.previs === tier; }); }
  function ago(t) {
    var min = Math.round((Date.now() - t) / 60000);
    if (min < 1) return "刚刚";
    if (min < 60) return min + " 分钟前";
    return Math.round(min / 60) + " 小时前";
  }

  /* ---------- 片段数据 → 白模素材 ---------- */

  function sceneName(key) {
    var info = B.sceneInfo(key);
    if (info) return info.name;
    var sc = B.sceneById(key);
    return sc ? sc.name : key;
  }
  function names(text) {
    return String(text || "")
      .replace(/\{c:([^}]+)\}/g, function (_, id) { var c = B.charById(id); return c ? c.name : id; })
      .replace(/\{s:([^}]+)\}/g, function (_, key) { return sceneName(key); })
      .replace(/\{p:([^}]+)\}/g, function (_, id) { var p = B.propById(id); return p ? p.name : id; })
      .replace(/\{t:[^}]+\}/g, "")
      .trim();
  }
  function charsOf(shot) { return (shot.refs || []).map(B.charById).filter(Boolean); }
  function propsOf(shot) { return (shot.refs || []).map(B.propById).filter(Boolean); }
  function scenesOf(shot) {
    return (shot.scenes || []).map(function (key) {
      var info = B.sceneInfo(key);
      return { key: key, name: sceneName(key), image: info ? info.image : null };
    });
  }
  function lineAfter(shot, label) {
    var line = String(shot.prompt || "").split("\n").find(function (l) { return l.indexOf(label) === 0; });
    return line ? names(line.slice(label.length)) : "";
  }
  function segmentsOf(shot) {
    var t = 0;
    var segs = String(shot.prompt || "").split("\n").map(function (line) {
      var m = line.match(/^c(\d+)\s*\{t:([\d.]+)\}\s*,?\s*(?:\(姿态:([^)]*)\))?\s*(.*)$/);
      if (!m) return null;
      var dur = parseFloat(m[2]);
      var raw = m[4] || "";
      var dialogue = null;
      var dm = raw.match(/(\{c:[^}]+\})\s*(?:画外音|说|道)?：(.+)$/);
      if (dm) {
        dialogue = { who: names(dm[1]), line: dm[2].trim() };
        raw = raw.slice(0, dm.index);
      }
      var seg = { start: t, end: t + dur, pose: names(m[3] || "").replace("-", "："), action: names(raw).replace(/[，。；\s]+$/, ""), dialogue: dialogue };
      t += dur;
      return seg;
    }).filter(Boolean);
    if (!segs.length) segs = [{ start: 0, end: shot.duration, pose: "", action: names(shot.title), dialogue: null }];
    return segs;
  }
  function pawnsOf(shot) {
    var firstScene = (shot.scenes || [])[0];
    var info = B.sceneInfo(firstScene);
    return charsOf(shot).map(function (c, i) {
      var a = (shot.anchors || []).find(function (x) { return x.asset === c.id && x.scene === firstScene; });
      var pt = a && info ? info.points.find(function (p) { return p.id === a.point; }) : null;
      var off = (shot.offscreen || []).some(function (o) { return o.asset === c.id; });
      return {
        id: c.id, name: c.name, color: B.colorOf(c.id),
        x: pt ? pt.x : 0.3 + 0.2 * (i % 3), y: pt ? pt.y : 0.8,
        pos: pt ? "位于" + pt.name : (off ? "后入镜" : "第 " + (i + 1) + " 个出场"),
        off: off
      };
    });
  }
  function refCandidates(shot) {
    return scenesOf(shot).filter(function (s) { return s.image; }).map(function (s) {
      return { id: "s:" + s.key, kind: "场景", name: s.name, image: s.image };
    }).concat(charsOf(shot).filter(function (c) { return c.image; }).map(function (c) {
      return { id: "c:" + c.id, kind: "角色", name: c.name, image: c.image };
    }), propsOf(shot).filter(function (p) { return p.image; }).map(function (p) {
      return { id: "p:" + p.id, kind: "道具", name: p.name, image: p.image };
    }));
  }
  function canvasText() { return B.ratio() === "16:9" ? "横屏 1280×720" : "竖屏 720×1280"; }

  function buildPrevisPrompt(shot, mode) {
    var segs = segmentsOf(shot);
    if (mode === "simple") {
      return scenesOf(shot).map(function (s) { return s.name; }).join("、") + "，约 " + shot.duration + " 秒。" +
        segs.map(function (s) { return fmt(s.start) + "–" + fmt(s.end) + "s " + [s.pose, s.action].filter(Boolean).join("，"); }).join("；") + "。";
    }
    var chars = charsOf(shot);
    var stand = lineAfter(shot, "人物站位锚定：");
    var lines = [
      "制作一个约 " + shot.duration + " 秒的白模预演视频，主题是「" + shot.scene + "｜" + shot.title + "」：" + chars.length + " 名主体、" + segs.length + " 个分镜。请实际完成建模、动画和渲染，不要只给剧本或操作教程。",
      "", "一、输出",
      canvasText() + "，24fps，约 " + shot.duration + " 秒，按下方 " + segs.length + " 镜时间轴硬切。输出 MP4、可编辑的 .blend 文件和交接文档。",
      "", "二、人物与视觉",
      "人物为简单人偶：球体头部、胶囊躯干、骨盆、双腿、双臂，站高约 1.7m，不做五官、手指和蒙皮。主体颜色：" +
        chars.map(function (c) { return c.name + "（" + colorName(B.colorOf(c.id)) + "）"; }).join("、") + "。哑光材质，画面无文字、字幕和声音。",
      "", "三、空间布局",
      (lineAfter(shot, "图中空间：") || shot.scene) + " 全片复用同一场景，切镜时直接切换相机。"
    ];
    if (stand) lines.push("初始站位：" + stand);
    lines.push("", "四、分镜时间轴");
    segs.forEach(function (s, i) {
      lines.push("S" + pad(i + 1) + " " + fmt(s.start) + "–" + fmt(s.end) + "s：" + [s.pose, s.action].filter(Boolean).join("；") + "。");
    });
    lines.push("", "五、相机与连续性", "每镜只安排一种主要运镜；人物不越轴，所有物体从第一帧起就存在，镜头之间全部硬切。");
    return lines.join("\n");
  }
  function finalRefs(shot) {
    var list = [];
    charsOf(shot).forEach(function (c) { if (c.image) list.push({ image: c.image, name: c.name, use: "外貌与服装" }); });
    scenesOf(shot).forEach(function (s) { if (s.image) list.push({ image: s.image, name: s.name, use: "场景结构与光线" }); });
    return list;
  }
  function buildFinalPrompt(shot, ver, mapping) {
    var segs = segmentsOf(shot);
    var props = propsOf(shot);
    var lines = ["【生成目标】",
      "真人写实电影风格短剧片段「" + shot.title + "」，" + shot.scene + "。画面里所有人物都是完整真人，不出现任何圆柱、胶囊、色块或占位标记。",
      "", "【参考素材职责】",
      "@视频1是粗粒度白模预演（" + ver.label + "），只提供主体站位、位移路径、进退场、机位、运镜、切镜和时序；不采用它的外观、材质和颜色。"];
    finalRefs(shot).forEach(function (r, i) { lines.push("参考图" + (i + 1) + "用于" + r.name + "的" + r.use + "。"); });
    lines.push("", "【人物与固定道具】");
    mapping.forEach(function (m) {
      var c = B.charById(m.char);
      if (c) lines.push(c.name + "：穿" + (m.outfit || "日常低饱和服装") + "。" + (c.desc || "") + "。");
    });
    if (props.length) lines.push("道具只出现" + props.map(function (p) { return p.name; }).join("、") + "，人物手里不出现其它物件。");
    lines.push("", "【场景与光线】", lineAfter(shot, "图中空间：") || shot.scene);
    segs.forEach(function (s, i) {
      lines.push("", "【镜头" + pad(i + 1) + "｜" + fmt(s.start) + "～" + fmt(s.end) + "秒】");
      lines.push("画面描述：" + (s.action || "按原文案") + "，机位、运镜与位移沿用@视频1。");
      lines.push("动作与表演：" + (s.pose || "按原文案") + "。");
      lines.push("台词：" + (s.dialogue ? s.dialogue.who + " {" + s.dialogue.line + "}" : "无，人物不发声、无口型。"));
    });
    lines.push("", "【白模主体对应】");
    mapping.forEach(function (m) {
      var c = B.charById(m.char);
      if (c) lines.push("@视频1中" + m.pos + "的" + colorName(m.color) + "主体对应" + c.name + "本人，成片中是穿" + (m.outfit || "日常低饱和服装") + "的真人。");
    });
    lines.push("参考视频里所有占位体都是人物，必须全部替换为真实人体；映射里的颜色只是占位标记色，成片衣着以本提示词为准。");
    return lines.join("\n");
  }

  /* ---------- 提示词版本 ---------- */

  function promptsOf(shot) {
    if (!prompts[shot.id]) prompts[shot.id] = [];
    return prompts[shot.id];
  }
  function savePrompt(shot, text, mode, source, createdAt) {
    var list = promptsOf(shot);
    var p = { id: "P" + (list.length + 1), text: text, mode: mode, source: source, createdAt: createdAt || Date.now() };
    list.push(p);
    return p;
  }
  function promptById(shot, id) {
    return promptsOf(shot).find(function (p) { return p.id === id; }) || null;
  }
  function cfgOf(shot) {
    if (!cfgs[shot.id]) {
      var list = promptsOf(shot);
      var p = list[list.length - 1] || savePrompt(shot, buildPrevisPrompt(shot, "struct"), "struct", "从分镜自动转写");
      cfgs[shot.id] = {
        tier: "flash",
        mode: p.mode,
        prompt: p.text,
        promptVer: p.id,
        source: null,
        refs: refCandidates(shot).filter(function (r) { return r.kind !== "道具"; }).slice(0, MAX_REFS).map(function (r) { return r.id; }),
        blender: "none",
        draft: "",
        attach: false
      };
    }
    return cfgs[shot.id];
  }
  function promptDirty(shot) {
    var cfg = cfgOf(shot);
    var p = promptById(shot, cfg.promptVer);
    return !p || p.text !== cfg.prompt;
  }
  function commitPrompt(shot) {
    var cfg = cfgOf(shot);
    if (!promptDirty(shot)) return promptById(shot, cfg.promptVer);
    var p = savePrompt(shot, cfg.prompt, cfg.mode, cfg.source || "手动编辑");
    cfg.promptVer = p.id;
    cfg.source = null;
    return p;
  }
  function loadPrompt(shot, id) {
    var cfg = cfgOf(shot);
    var p = promptById(shot, id);
    if (!p) return;
    cfg.prompt = p.text;
    cfg.mode = p.mode;
    cfg.promptVer = p.id;
    cfg.source = null;
  }
  function promptUsers(shot, id) {
    return previsList(shot.id).filter(function (v) { return v.promptVer === id; }).map(function (v) { return v.label.replace("白模 ", ""); }).reverse();
  }

  function previsList(shotId) { return B.versions(shotId).filter(function (v) { return v.kind === "previs"; }); }
  function verById(shotId, id) { return B.versions(shotId).find(function (v) { return v.id === id; }) || null; }
  function prevShot(shot) {
    var list = B.shots();
    var i = list.findIndex(function (s) { return s.id === shot.id; });
    return i > 0 ? list[i - 1] : null;
  }
  function lastUsablePrevis(shot) {
    return shot ? previsList(shot.id).find(function (v) { return TIERS[v.tier].blender; }) : null;
  }
  function editCost(shot, ver) {
    var m = tierModel(ver.tier);
    return Math.ceil(m.rate * shot.duration * EDIT_RATE);
  }
  function durationIssue(shot) {
    if (shot.duration > MAX_DUR) return "片段 " + shot.duration + "s，白模单次最长 " + MAX_DUR + "s";
    var short = segmentsOf(shot).filter(function (s) { return s.end - s.start < MIN_SEG; }).length;
    return short ? short + " 个分镜不足 1 秒" : "";
  }

  function nextLabel(shot) { return "白模 v" + (previsList(shot.id).length + 1); }
  function curShot() { return shotById(ui.shotId) || B.shot(); }
  function selVer(shot) { return ui.sel ? verById(shot.id, ui.sel) : null; }

  /* ---------- 生成 / 修改 ---------- */

  function startJob(shot, opts) {
    if (ui.job) { toast("上一个白模还在生成，请稍候"); return false; }
    if (!B.spend(opts.cost)) return false;
    setPlaying(false);
    ui.job = { shotId: shot.id, label: opts.label, base: opts.base, tier: opts.tier };
    ui.sel = null;
    render();
    toast("已提交 " + opts.label + " · " + opts.cost + " 积分（实际约 " + TIERS[opts.tier].eta + "）");
    setTimeout(function () {
      var entry = B.addVersion(shot.id, {
        kind: "previs", model: tierModel(opts.tier).id, resolution: "", station: false, label: opts.label, silent: true,
        meta: { tier: opts.tier, base: opts.base, note: opts.note, attach: !!opts.attach, prompt: opts.prompt, promptVer: opts.promptVer, refs: opts.refs, blender: opts.blender }
      });
      ui.job = null;
      if (ui.shotId === shot.id) ui.sel = entry.id;
      B.rerender();
      render();
      toast(opts.label + " 已生成，已放入资产库「白模」");
    }, opts.delay || 2600);
    return true;
  }

  function generate(shot) {
    var cfg = cfgOf(shot);
    var issue = durationIssue(shot);
    if (issue) { toast(issue); return; }
    var p = commitPrompt(shot);
    var m = tierModel(cfg.tier);
    startJob(shot, {
      cost: Math.ceil(m.rate * shot.duration), label: nextLabel(shot), tier: cfg.tier, base: null,
      note: "按提示词 " + p.id + " 生成", prompt: p.text, promptVer: p.id, refs: cfg.refs.slice(), blender: cfg.blender
    });
  }

  function edit(shot, base) {
    var cfg = cfgOf(shot);
    var input = $("#pv-draft");
    if (input) cfg.draft = input.value;
    var text = cfg.draft.trim();
    if (!text) { toast("先说说要改哪里"); if (input) input.focus(); return; }
    var ok = startJob(shot, {
      cost: editCost(shot, base), label: nextLabel(shot), tier: base.tier, base: base.id, delay: 2200,
      note: text, attach: cfg.attach, prompt: base.prompt, promptVer: base.promptVer, refs: base.refs, blender: base.blender
    });
    if (ok) { cfg.draft = ""; cfg.attach = false; }
  }

  function mappingOf(shot) {
    return pawnsOf(shot).map(function (p) {
      var c = B.charById(p.id);
      return { color: p.color, char: p.id, pos: p.pos, outfit: c && c.look ? c.look.replace(/-/g, "、") : "" };
    });
  }

  function generateFromRef(shotId, key, model, resolution) {
    var target = B.shots().find(function (s) { return s.id === shotId; });
    var p = key.split("/");
    var src = B.shots().find(function (s) { return s.id === p[0]; });
    var ver = src && verById(src.id, p[1]);
    if (!target || !ver) { toast("引用的白模版本已不存在"); return false; }
    var same = src.id === target.id;
    var label = same ? ver.label : B.segCode(src) + " " + ver.label;
    return B.runJob(shotId, {
      cost: model.cost,
      label: "参考 " + label + " 生成成片中…",
      delay: 2400,
      video: {
        kind: "final", model: model.id, resolution: resolution, station: false,
        meta: { previs: same ? ver.id : null, previsLabel: label, finalPrompt: buildFinalPrompt(target, ver, mappingOf(target)) + "\n\n" + APPENDIX }
      },
      done: function () { toast("已参考 " + label + " 生成成片"); }
    });
  }

  function sheetOf(shot, ver) {
    if (!sheets[ver.id]) {
      var mapping = mappingOf(shot);
      var first = B.models().find(function (m) { return m.refVideo; });
      sheets[ver.id] = { mapping: mapping, model: first ? first.id : null, resolution: "720P", prompt: buildFinalPrompt(shot, ver, mapping), showPrompt: false, dirty: false };
    }
    return sheets[ver.id];
  }

  /* ---------- 弹窗 ---------- */

  function studioEl() {
    var el = $("#pv-studio");
    if (!el) {
      el = document.createElement("div");
      el.className = "pv-mask";
      el.id = "pv-studio";
      el.hidden = true;
      el.innerHTML = '<div class="pv-studio" role="dialog" aria-modal="true" aria-label="白模预演"></div>';
      document.body.appendChild(el);
    }
    return el;
  }
  function open(shotId, verId) {
    ui.open = true;
    ui.shotId = shotId || B.shot().id;
    var list = previsList(ui.shotId);
    ui.sel = verId || (list[0] ? list[0].id : null);
    ui.plist = false;
    ui.viewPrompt = null;
    studioEl().hidden = false;
    render();
  }
  function close() {
    setPlaying(false);
    ui.open = false;
    studioEl().hidden = true;
  }

  function render() {
    if (!ui.open) return;
    var shot = curShot();
    var segs = segmentsOf(shot);
    $(".pv-studio", studioEl()).innerHTML =
      '<header class="pv-studio-head">' +
        '<span class="pv-studio-title">' + CUBE + "白模预演</span>" +
        '<select class="pv-shot-select" data-pv-input="shot" aria-label="切换片段">' + B.shots().map(function (s) {
          return '<option value="' + s.id + '"' + (s.id === shot.id ? " selected" : "") + ">" + esc(B.segCode(s) + " " + (s.title || "片段 " + s.no)) + "</option>";
        }).join("") + "</select>" +
        '<small>' + shot.duration + "s · " + segs.length + " 个分镜 · " + charsOf(shot).length + " 名主体 · 先用几何人偶定站位、走位和运镜，满意后参考生成成片</small>" +
        '<button type="button" class="pv-close" data-pv="close" aria-label="关闭">×</button>' +
      "</header>" +
      '<div class="pv-studio-body">' +
        '<aside class="pv-col pv-versions">' + versionsHtml(shot) + "</aside>" +
        '<section class="pv-col pv-main">' + mainHtml(shot) + "</section>" +
        '<aside class="pv-col pv-setup">' + setupHtml(shot) + "</aside>" +
      "</div>";
  }

  /* 左栏：版本树 */
  function versionsHtml(shot) {
    var list = previsList(shot.id);
    var byId = {};
    list.forEach(function (v) { byId[v.id] = v; });
    var kids = {};
    var roots = [];
    list.slice().sort(function (a, b) { return a.createdAt - b.createdAt; }).forEach(function (v) {
      if (v.base && byId[v.base]) (kids[v.base] = kids[v.base] || []).push(v);
      else roots.push(v);
    });
    var refKey = B.shot().previsRef;
    function node(v, depth) {
      var finals = B.versions(shot.id).filter(function (x) { return x.previs === v.id; }).length;
      var on = ui.sel === v.id;
      return '<button type="button" class="pv-vnode' + (on ? " on" : "") + '" data-pv="sel" data-v="' + v.id + '" style="--depth:' + depth + '">' +
          '<span class="pv-vnode-top"><b>' + esc(v.label.replace("白模 ", "")) + "</b>" +
            '<em class="pv-chip">' + esc(v.promptVer || "—") + "</em>" +
            "<small>" + TIERS[v.tier].name + " · " + ago(v.createdAt) + "</small></span>" +
          '<span class="pv-vnode-note">' + esc(v.base ? "改：" + v.note : v.note) + (v.attach ? " · 附截图" : "") + "</span>" +
          ((finals || refKey === shot.id + "/" + v.id) ? '<span class="pv-vnode-tags">' + (finals ? "<i>成片 " + finals + "</i>" : "") + (refKey === shot.id + "/" + v.id ? "<i>已引用</i>" : "") + "</span>" : "") +
        "</button>" + (kids[v.id] || []).map(function (c) { return node(c, depth + 1); }).join("");
    }
    var job = ui.job && ui.job.shotId === shot.id
      ? '<div class="pv-vnode is-job" style="--depth:0"><span class="pv-vnode-top"><b>' + esc(ui.job.label.replace("白模 ", "")) + '</b><small>生成中…</small></span><span class="pv-vnode-note">' + (ui.job.base ? "基于 " + esc(verById(shot.id, ui.job.base).label.replace("白模 ", "")) + " 修改" : TIERS[ui.job.tier].name + " · 新生成") + "</span></div>"
      : "";
    return '<div class="pv-col-head"><b>版本</b><small>' + list.length + ' 个</small><button type="button" class="pv-link" data-pv="new">+ 新白模</button></div>' +
      '<p class="pv-col-tip">缩进表示基于哪个版本改出来；标签是所用的提示词版本</p>' +
      '<div class="pv-vlist">' + job + (roots.length ? roots.map(function (v) { return node(v, 0); }).join("") : (job ? "" : '<p class="pv-empty">还没有白模，在右侧确认设置后生成</p>')) + "</div>";
  }

  /* 中栏：预览 + 修改 + 去向 */
  function mainHtml(shot) {
    var ver = selVer(shot);
    var land = B.ratio() === "16:9";
    if (ui.job && ui.job.shotId === shot.id && !ver) {
      return '<div class="pv-stage-wrap"><div class="pv-frame' + (land ? " is-land" : "") + '"><div class="pv-loading"><i class="pv-spin"></i><b>' + esc(ui.job.label) + " 生成中</b><small>" + TIERS[ui.job.tier].name + " · 实际约 " + TIERS[ui.job.tier].eta + "，可以先关闭弹窗，生成完会放入资产库</small></div></div></div>";
    }
    if (!ver) {
      return '<div class="pv-stage-wrap"><div class="pv-frame is-empty' + (land ? " is-land" : "") + '"><div class="pv-loading">' + CUBE + "<b>新白模</b><small>右侧确认档位、提示词和参考图后点「生成白模」</small></div></div></div>";
    }
    var cfg = cfgOf(shot);
    var refKey = shot.id + "/" + ver.id;
    var target = B.shot();
    var refd = target.previsRef === refKey;
    return '<div class="pv-stage-wrap"><div class="pv-frame' + (land ? " is-land" : "") + '">' + stageHtml(shot, ver) + "</div></div>" +
      '<div class="pv-composer">' +
        '<span class="pv-composer-label">基于 ' + esc(ver.label.replace("白模 ", "")) + " 修改</span>" +
        '<input id="pv-draft" data-pv-input="draft" value="' + esc(cfg.draft) + '" placeholder="说说要改哪里，如：0–3 秒人物转向左边、分镜 2 机位再低一点" autocomplete="off">' +
        '<button type="button" class="pv-icon' + (cfg.attach ? " on" : "") + '" data-pv="attach" title="附带当前帧截图，指给模型看要改的位置" aria-pressed="' + cfg.attach + '">' + CAMERA + "</button>" +
        '<button type="button" class="pv-send" data-pv="send"' + (ui.job ? " disabled" : "") + ">修改 ✦" + editCost(shot, ver) + "</button>" +
      "</div>" +
      '<div class="pv-acts">' +
        '<button type="button" class="pv-btn primary" data-pv="refgen">✦ 参考此白模生成成片</button>' +
        '<button type="button" class="pv-btn" data-pv="use-ref"' + (refd ? " disabled" : "") + ">" + (refd ? "已引用到 " + esc(B.segCode(target)) : "引用到 " + esc(B.segCode(target)) + " 编辑区") + "</button>" +
        '<button type="button" class="pv-btn" data-pv="use-prompt">载入提示词 ' + esc(ver.promptVer || "") + "</button>" +
        '<button type="button" class="pv-btn" data-pv="dl">下载产物</button>' +
      "</div>";
  }

  function stageHtml(shot, ver) {
    var segs = segmentsOf(shot);
    if (ui.lastShot !== shot.id || ui.seg >= segs.length) { ui.seg = 0; ui.lastShot = shot.id; }
    var base = ver.base ? verById(shot.id, ver.base) : null;
    var no = parseInt(ver.label.replace(/\D/g, ""), 10) || 1;
    return '<div class="pv-world' + (ui.playing ? " is-playing" : "") + '" id="pv-world">' +
        '<div class="pv-floor"></div>' +
        '<div class="pv-block" style="left:56%;top:50%;width:16%;height:15%"></div>' +
        '<div class="pv-block" style="left:8%;top:55%;width:22%;height:6%"></div>' +
        '<div class="pv-block" style="left:78%;top:53%;width:20%;height:9%"></div>' +
        pawnsOf(shot).map(function (p, i) {
          var shift = (no - 1) * 0.05 * (i % 2 ? -1 : 1);
          var top = 0.55 + (p.y - 0.6) * 0.55;
          return '<div class="pv-pawn' + (p.off ? " is-off" : "") + '" style="--c:' + p.color + ";left:" + ((p.x + shift) * 100).toFixed(1) + "%;top:" + (top * 100).toFixed(1) + '%"><i class="h"></i><i class="b"></i><i class="l"></i></div>';
        }).join("") +
      "</div>" +
      '<div class="pv-meta"><b>' + esc(ver.label) + "</b> · " + TIERS[ver.tier].name + " · 提示词 " + esc(ver.promptVer || "—") + (base ? " · 基于 " + esc(base.label.replace("白模 ", "")) : "") + "</div>" +
      '<button type="button" class="pv-play" data-pv="play" aria-label="播放白模">' + (ui.playing ? "❚❚" : "▶") + "</button>" +
      '<div class="pv-dock">' +
        '<div class="pv-caption" id="pv-caption">' + esc(captionOf(segs, ui.seg)) + "</div>" +
        '<div class="pv-segs" id="pv-segs">' + segs.map(function (s, i) {
          return '<button type="button" class="pv-seg' + (i === ui.seg ? " on" : "") + '" data-pv="seek" data-i="' + i + '" style="flex:' + (s.end - s.start) + '">S' + pad(i + 1) + "</button>";
        }).join("") + '<i class="pv-playhead" id="pv-playhead" style="left:' + (segs[ui.seg] ? segs[ui.seg].start / shot.duration * 100 : 0) + '%"></i></div>' +
        '<div class="pv-legend">' + pawnsOf(shot).map(function (p) {
          return '<span><i class="pv-dot" style="--c:' + p.color + '"></i>' + esc(p.name) + "</span>";
        }).join("") + "</div>" +
      "</div>";
  }

  /* 右栏：生成设置 */
  function setupHtml(shot) {
    var cfg = cfgOf(shot);
    var m = tierModel(cfg.tier);
    var issue = durationIssue(shot);
    var cost = Math.ceil(m.rate * shot.duration);
    var prev = prevShot(shot);
    var prevV = lastUsablePrevis(prev);
    var blenderOk = TIERS[cfg.tier].blender;
    return '<div class="pv-setup-scroll">' +
      '<section class="pv-sec"><div class="pv-sec-head">档位</div><div class="pv-tiers">' +
        ["flash", "pro", "lite"].map(function (k) {
          var tm = tierModel(k);
          return '<button type="button" class="pv-tier' + (cfg.tier === k ? " on" : "") + '" data-pv="tier" data-tier="' + k + '"><b>' + TIERS[k].name + (k === "flash" ? "<em>推荐</em>" : "") + "</b><small>" + tm.rate + " 积分/秒 · " + (k === "lite" ? "仅视频" : "含 .blend") + "</small></button>";
        }).join("") + "</div></section>" +
      '<section class="pv-sec">' + promptSecHtml(shot) + "</section>" +
      '<section class="pv-sec"><div class="pv-sec-head">参考图<small>' + cfg.refs.length + " / " + MAX_REFS + " · 建议至少 1 张场景图锁定空间</small></div>" +
        '<div class="pv-refs">' + refCandidates(shot).map(function (r) {
          return '<button type="button" class="pv-ref' + (cfg.refs.indexOf(r.id) > -1 ? " on" : "") + '" data-pv="ref" data-ref="' + esc(r.id) + '"><img src="' + esc(r.image) + '" alt=""><span><em>' + r.kind + "</em>" + esc(r.name) + "</span></button>";
        }).join("") + "</div></section>" +
      '<section class="pv-sec"><div class="pv-sec-head">Blender 工程<small>' + (blenderOk ? "在已有场景上继续搭，多片段空间保持一致" : "Lite 不能导入工程") + '</small></div><div class="pv-radios">' +
        radio(cfg, "none", "不使用", "从零搭建场景", false) +
        radio(cfg, "prev", "沿用上一片段的白模工程", prevV ? B.segCode(prev) + " · " + prevV.label : "上一片段还没有 Pro / Flash 白模", !blenderOk || !prevV) +
        radio(cfg, "upload", "上传 .blend 文件", "已有场景或模型", !blenderOk) + "</div></section>" +
      "</div>" +
      '<footer class="pv-setup-foot">' +
        (issue ? '<span class="warn">' + esc(issue) + "</span>" : "<span>" + shot.duration + " 秒 · " + TIERS[cfg.tier].name + " " + m.rate + " 积分/秒" + (promptDirty(shot) ? " · 生成时保存为 P" + (promptsOf(shot).length + 1) : "") + "</span>") +
        '<button type="button" class="pv-btn primary" data-pv="generate"' + (ui.job || issue ? " disabled" : "") + ">" + (ui.job ? "生成中…" : "生成白模 ✦" + cost) + "</button>" +
      "</footer>";
  }

  function promptSecHtml(shot) {
    var cfg = cfgOf(shot);
    var cur = promptById(shot, cfg.promptVer);
    var dirty = promptDirty(shot);
    var list = promptsOf(shot);
    var html = '<div class="pv-sec-head">白模提示词' +
        '<button type="button" class="pv-pver' + (ui.plist ? " on" : "") + '" data-pv="plist" title="提示词版本记录">' + esc(cur ? cur.id : "—") + (dirty ? " · 已修改" : "") + " · 共 " + list.length + " 版 ▾</button>" +
        '<span class="pv-end pv-tabs"><button type="button" class="' + (cfg.mode === "struct" ? "on" : "") + '" data-pv="mode" data-mode="struct">结构化</button><button type="button" class="' + (cfg.mode === "simple" ? "on" : "") + '" data-pv="mode" data-mode="simple">简单</button></span>' +
      "</div>";
    if (ui.plist) {
      html += '<div class="pv-plist">' + list.slice().reverse().map(function (p) {
        var users = promptUsers(shot, p.id);
        var on = p.id === cfg.promptVer;
        return '<div class="pv-pitem' + (on ? " on" : "") + '">' +
            '<div class="pv-pitem-top"><b>' + p.id + "</b><span>" + esc(p.source) + "</span><small>" + ago(p.createdAt) + (users.length ? " · 用于 " + users.join("、") : " · 未使用") + "</small>" +
              '<span class="pv-end"><button type="button" class="pv-link" data-pv="pview" data-p="' + p.id + '">' + (ui.viewPrompt === p.id ? "收起" : "查看") + "</button>" +
              (on && !dirty ? '<em class="pv-cur">当前</em>' : '<button type="button" class="pv-link" data-pv="pload" data-p="' + p.id + '">载入</button>') + "</span></div>" +
            (ui.viewPrompt === p.id ? '<pre class="pv-pre">' + esc(p.text) + "</pre>" : "") +
          "</div>";
      }).join("") + "</div>";
    }
    html += '<textarea class="pv-textarea" id="pv-prompt" data-pv-input="prompt" spellcheck="false">' + esc(cfg.prompt) + "</textarea>" +
      '<div class="pv-pstatus" id="pv-pstatus">' + pstatusHtml(shot) + "</div>";
    return html;
  }
  function pstatusHtml(shot) {
    var cfg = cfgOf(shot);
    var dirty = promptDirty(shot);
    var users = promptUsers(shot, cfg.promptVer);
    if (dirty) {
      return '<span class="warn">基于 ' + cfg.promptVer + " 有未保存的修改</span>" +
        '<span class="pv-end"><button type="button" class="pv-link" data-pv="prevert">撤销</button><button type="button" class="pv-link strong" data-pv="psave">保存为 P' + (promptsOf(shot).length + 1) + "</button></span>";
    }
    return "<span>" + cfg.promptVer + " 已保存" + (users.length ? " · 用于 " + users.join("、") : "") + '</span><span class="pv-end"><button type="button" class="pv-link" data-pv="regen-prompt">从分镜重新转写</button></span>';
  }

  function radio(cfg, value, label, sub, off) {
    var checked = cfg.blender === value && !off;
    return '<label class="pv-radio' + (off ? " is-off" : "") + '"><input type="radio" name="pv-blender" value="' + value + '"' + (checked ? " checked" : "") + (off ? " disabled" : "") + ' data-pv-input="blender">' + label + "<small>" + esc(sub) + "</small></label>";
  }

  function thumbHtml(shot) {
    return '<span class="pv-thumb">' + pawnsOf(shot).map(function (p) {
      return '<i style="--c:' + p.color + ";left:" + (p.x * 100).toFixed(0) + '%"></i>';
    }).join("") + "</span>";
  }

  function captionOf(segs, i) {
    var s = segs[i] || segs[0];
    return "S" + pad(i + 1) + " " + fmt(s.start) + "–" + fmt(s.end) + "s · " + [s.pose, s.action].filter(Boolean).join("；");
  }

  function paintPlay(shot) {
    var head = $("#pv-playhead");
    var cap = $("#pv-caption");
    var world = $("#pv-world");
    if (!head || !cap || !world) { ui.playing = false; return; }
    var segs = segmentsOf(shot);
    var t = Math.min(shot.duration, (performance.now() - ui.playFrom) / 1000);
    var i = segs.findIndex(function (s) { return t >= s.start && t < s.end; });
    if (i < 0) i = segs.length - 1;
    ui.seg = i;
    head.style.left = (t / shot.duration * 100) + "%";
    cap.textContent = captionOf(segs, i);
    $$("#pv-segs .pv-seg").forEach(function (b, k) { b.classList.toggle("on", k === i); });
    if (t >= shot.duration) { setPlaying(false); ui.seg = 0; return; }
    if (ui.playing) ui.raf = requestAnimationFrame(function () { paintPlay(shot); });
  }
  function setPlaying(on) {
    ui.playing = on;
    cancelAnimationFrame(ui.raf);
    var world = $("#pv-world");
    var btn = $('[data-pv="play"]');
    if (world) world.classList.toggle("is-playing", on);
    if (btn) btn.textContent = on ? "❚❚" : "▶";
  }

  /* ---------- 参考白模生成成片 ---------- */

  function sheetEl() {
    var el = $("#pv-sheet");
    if (!el) {
      el = document.createElement("div");
      el.className = "pv-mask";
      el.id = "pv-sheet";
      el.hidden = true;
      el.innerHTML = '<div class="pv-sheet" role="dialog" aria-modal="true" aria-label="参考白模生成成片"></div>';
      document.body.appendChild(el);
    }
    return el;
  }
  function openRefGen(ver) {
    ui.sheetVer = ver.id;
    ui.sheetShot = ui.shotId;
    sheetEl().hidden = false;
    renderSheet();
  }
  function closeSheet() {
    ui.sheetVer = null;
    sheetEl().hidden = true;
  }
  function renderSheet() {
    var shot = shotById(ui.sheetShot);
    var ver = shot ? verById(shot.id, ui.sheetVer) : null;
    if (!ver) { closeSheet(); return; }
    var sh = sheetOf(shot, ver);
    var chars = charsOf(shot);
    var segs = segmentsOf(shot);
    var dialogues = segs.filter(function (s) { return s.dialogue; });
    var keepLines = dialogues.every(function (s) { return sh.prompt.indexOf("{" + s.dialogue.line + "}") > -1; });
    var usedChars = sh.mapping.map(function (m) { return m.char; });
    var unique = usedChars.every(function (id, i) { return usedChars.indexOf(id) === i; });
    var withImage = sh.mapping.every(function (m) { var c = B.charById(m.char); return c && c.image; });
    var model = B.models().find(function (x) { return x.id === sh.model; });
    var resList = model && model.resolutions ? model.resolutions : ["480P", "720P", "1080P"];
    $(".pv-sheet", sheetEl()).innerHTML =
      '<header class="pv-sheet-head"><div><h3>参考 ' + esc(ver.label) + " 生成成片</h3><small>" + esc(shot.scene) + " · " + shot.duration + "s · 白模只提供站位、走位、机位和运镜，外观按角色参考图生成</small></div>" +
        '<button type="button" class="pv-close" data-pv="close-sheet" aria-label="关闭">×</button></header>' +
      '<div class="pv-sheet-body">' +
        '<section class="pv-sec"><div class="pv-sec-head">白模主体对应<small>颜色只是占位标记，成片按这里的角色和服装生成</small></div><div class="pv-map">' +
          sh.mapping.map(function (m, i) {
            return '<div class="pv-map-row"><div class="pv-map-src"><i class="pv-dot" style="--c:' + m.color + '"></i>' + colorName(m.color) + "<small>" + esc(m.pos) + "</small></div>" +
              '<select data-pv-input="map-char" data-i="' + i + '">' + chars.map(function (c) { return '<option value="' + c.id + '"' + (c.id === m.char ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("") + "</select>" +
              '<input data-pv-input="map-outfit" data-i="' + i + '" value="' + esc(m.outfit) + '" placeholder="服装：款式 + 颜色"></div>';
          }).join("") + "</div></section>" +
        '<section class="pv-sec"><div class="pv-sec-head">视频模型<small>只列支持参考视频的模型</small></div><div class="pv-models">' +
          B.models().filter(function (m) { return !m.draft && !m.previs; }).map(function (m) {
            return '<button type="button" class="pv-model' + (m.id === sh.model ? " on" : "") + '" data-pv="model" data-id="' + m.id + '"' + (m.refVideo ? "" : " disabled") + ">" + esc(m.name) + "<small>" + (m.refVideo ? "✦ " + m.cost : "不支持参考视频") + "</small></button>";
          }).join("") + "</div>" +
          '<div class="pv-seg-row">' + resList.map(function (r) { return '<button type="button" class="' + (r === sh.resolution ? "on" : "") + '" data-pv="res" data-res="' + r + '">' + r + "</button>"; }).join("") + "</div></section>" +
        '<section class="pv-sec"><div class="pv-sec-head">成片提示词<small>已按原文案 + 白模交接文档自动扩写 · ' + sh.prompt.length + " 字" + (sh.dirty ? " · 已手动修改" : "") + '</small><span class="pv-end"><button type="button" class="pv-link" data-pv="toggle-prompt">' + (sh.showPrompt ? "收起" : "查看 / 编辑") + "</button></span></div>" +
          (sh.showPrompt ? '<textarea class="pv-textarea" data-pv-input="final" spellcheck="false">' + esc(sh.prompt) + '</textarea><p class="pv-hint">提交时末尾自动拼接固定附录：' + esc(APPENDIX.slice(0, 60)) + "…</p>" : "") +
        "</section>" +
        '<div class="pv-checks">' +
          check(keepLines, dialogues.length ? "台词逐字保留" : "本片段无台词") +
          check(unique, unique ? "主体与角色一一对应" : "两个主体对应了同一角色") +
          check(withImage, withImage ? "角色都有参考图" : "有角色缺参考图") +
        "</div>" +
      "</div>" +
      '<footer class="pv-sheet-foot"><span>参考素材：@视频1 ' + esc(ver.label) + " + " + finalRefs(shot).length + " 张参考图</span><span class=\"pv-sp\"></span>" +
        '<button type="button" class="pv-btn" data-pv="close-sheet">取消</button>' +
        '<button type="button" class="pv-btn primary" data-pv="submit"' + (model ? "" : " disabled") + ">生成成片 ✦ " + (model ? model.cost : 0) + "</button></footer>";
  }
  function check(ok, text) { return '<span class="' + (ok ? "" : "warn") + '"><i>' + (ok ? "✓" : "!") + "</i>" + esc(text) + "</span>"; }

  /* ---------- 中控台的版本历史：只列视频版本，成片标出参考的白模 ---------- */

  function drawerEl() {
    var el = $("#pv-history");
    if (!el) {
      el = document.createElement("aside");
      el.className = "pv-history";
      el.id = "pv-history";
      el.hidden = true;
      document.body.appendChild(el);
    }
    return el;
  }
  function openHistory() {
    ui.historyOpen = true;
    drawerEl().hidden = false;
    renderHistory();
  }
  function closeHistory() {
    ui.historyOpen = false;
    drawerEl().hidden = true;
  }
  function renderHistory() {
    if (!ui.historyOpen) return;
    var shot = B.shot();
    var list = B.versions(shot.id).filter(function (v) { return v.kind !== "previs"; });
    var cur = B.activeVersion();
    drawerEl().innerHTML =
      '<header class="pv-history-head"><div><h3>版本历史</h3><small>' + esc(shot.scene) + " · " + esc(shot.title) + "</small></div>" +
        '<button type="button" class="pv-close" data-pv="close-history" aria-label="关闭">×</button></header>' +
      '<p class="pv-history-tip">白模的版本在「白模预演」里查看；参考白模生成的成片会标出来源。</p>' +
      '<div class="pv-tree">' + (list.length ? list.map(function (v) {
        var on = cur && cur.id === v.id;
        var model = B.models().find(function (m) { return m.id === v.model; });
        var detail = v.finalPrompt;
        var kind = v.kind === "draft" ? { tag: "样片", cls: "draft" } : { tag: "成片", cls: "final" };
        return '<div class="pv-node' + (on ? " on" : "") + '" style="--depth:0"><div class="pv-node-card">' +
          '<div class="pv-node-top"><span class="pv-kind ' + kind.cls + '">' + kind.tag + "</span><b>" + esc(v.label) + "</b><small>" + esc((model ? model.name : "") + (v.resolution ? " · " + v.resolution : "")) + "</small>" + (on ? '<em class="pv-cur">当前</em>' : "") + "<time>" + ago(v.createdAt) + "</time></div>" +
          '<p class="pv-node-note">' + esc(v.previsLabel ? "参考 " + v.previsLabel + " 生成" : v.kind === "draft" ? "低成本预览" : "直接生成") + "</p>" +
          (ui.expanded[v.id] && detail ? '<pre class="pv-node-detail">' + esc(detail) + "</pre>" : "") +
          '<div class="pv-node-acts">' +
            (on ? "" : '<button type="button" data-pv="h-select" data-v="' + v.id + '">切换到此版本</button>') +
            (v.previs ? '<button type="button" data-pv="h-previs" data-v="' + v.previs + '">查看白模</button>' : "") +
            (detail ? '<button type="button" data-pv="h-detail" data-v="' + v.id + '">' + (ui.expanded[v.id] ? "收起提示词" : "提示词") + "</button>" : "") +
          "</div></div></div>";
      }).join("") : '<p class="pv-history-empty">这个片段还没有生成记录</p>') + "</div>";
  }

  /* ---------- 交互 ---------- */

  document.addEventListener("click", function (e) {
    if (e.target === $("#pv-sheet")) { closeSheet(); return; }
    if (e.target === $("#pv-studio")) { close(); return; }
    var t = e.target.closest("[data-pv]");
    if (!t || t.disabled) return;
    var act = t.dataset.pv;

    if (act === "close-history") { closeHistory(); return; }
    if (act === "h-select") { B.select(B.shot().id, t.dataset.v); return; }
    if (act === "h-previs") { closeHistory(); open(B.shot().id, t.dataset.v); return; }
    if (act === "h-detail") { ui.expanded[t.dataset.v] = !ui.expanded[t.dataset.v]; renderHistory(); return; }

    if (act === "close-sheet") { closeSheet(); return; }
    if (act === "toggle-prompt" || act === "model" || act === "res" || act === "submit") { sheetAction(act, t); return; }

    var shot = curShot();
    var cfg = cfgOf(shot);
    var ver = selVer(shot);
    if (act === "close") { close(); return; }
    if (act === "sel") { setPlaying(false); ui.sel = t.dataset.v; render(); return; }
    if (act === "new") { setPlaying(false); ui.sel = null; render(); var ta = $("#pv-prompt"); if (ta) ta.focus(); return; }
    if (act === "tier") { cfg.tier = t.dataset.tier; if (!TIERS[cfg.tier].blender) cfg.blender = "none"; render(); return; }
    if (act === "generate") { generate(shot); return; }
    if (act === "ref") {
      var at = cfg.refs.indexOf(t.dataset.ref);
      if (at > -1) cfg.refs.splice(at, 1);
      else if (cfg.refs.length >= MAX_REFS) { toast("最多 " + MAX_REFS + " 张参考图"); return; }
      else cfg.refs.push(t.dataset.ref);
      render();
      return;
    }

    if (act === "plist") { ui.plist = !ui.plist; render(); return; }
    if (act === "pview") { ui.viewPrompt = ui.viewPrompt === t.dataset.p ? null : t.dataset.p; render(); return; }
    if (act === "pload") {
      if (promptDirty(shot)) toast("未保存的修改已放弃，载入 " + t.dataset.p);
      else toast("已载入提示词 " + t.dataset.p);
      loadPrompt(shot, t.dataset.p);
      render();
      return;
    }
    if (act === "psave") { var p = commitPrompt(shot); render(); toast("已保存为提示词 " + p.id); return; }
    if (act === "prevert") { loadPrompt(shot, cfg.promptVer); render(); return; }
    if (act === "mode") {
      if (cfg.mode === t.dataset.mode) return;
      cfg.mode = t.dataset.mode;
      cfg.prompt = buildPrevisPrompt(shot, cfg.mode);
      cfg.source = cfg.mode === "simple" ? "简单模式转写" : "结构化转写";
      render();
      return;
    }
    if (act === "regen-prompt") {
      cfg.prompt = buildPrevisPrompt(shot, cfg.mode);
      cfg.source = "从分镜重新转写";
      render();
      toast(promptDirty(shot) ? "已按当前分镜重新转写，保存或生成时记为新版本" : "分镜没有变化，提示词一致");
      return;
    }

    if (act === "play") {
      if (ui.playing) { setPlaying(false); return; }
      var segs = segmentsOf(shot);
      ui.playFrom = performance.now() - (segs[ui.seg] ? segs[ui.seg].start : 0) * 1000;
      setPlaying(true);
      paintPlay(shot);
      return;
    }
    if (act === "seek") {
      setPlaying(false);
      ui.seg = Number(t.dataset.i);
      var list = segmentsOf(shot);
      $("#pv-caption").textContent = captionOf(list, ui.seg);
      $("#pv-playhead").style.left = (list[ui.seg].start / shot.duration * 100) + "%";
      $$("#pv-segs .pv-seg").forEach(function (b, k) { b.classList.toggle("on", k === ui.seg); });
      return;
    }
    if (!ver) return;
    if (act === "attach") {
      cfg.attach = !cfg.attach;
      t.classList.toggle("on", cfg.attach);
      t.setAttribute("aria-pressed", String(cfg.attach));
      toast(cfg.attach ? "已附带当前帧（" + captionOf(segmentsOf(shot), ui.seg).split(" ·")[0] + "）截图" : "已取消附带截图");
      return;
    }
    if (act === "send") { setPlaying(false); edit(shot, ver); return; }
    if (act === "refgen") { setPlaying(false); openRefGen(ver); return; }
    if (act === "use-ref") { B.setPrevisRef(shot.id + "/" + ver.id); render(); return; }
    if (act === "use-prompt") {
      if (!ver.promptVer) return;
      loadPrompt(shot, ver.promptVer);
      ui.plist = false;
      render();
      toast("已把 " + ver.promptVer + " 载入右侧，可修改后生成新白模");
      return;
    }
    if (act === "dl") { toast("演示：下载 " + ver.label + " · MP4" + (TIERS[ver.tier].blender ? " / .blend" : "") + " / brief.md"); }
  });

  function sheetAction(act, t) {
    var shot = shotById(ui.sheetShot);
    var ver = verById(shot.id, ui.sheetVer);
    var sh = sheetOf(shot, ver);
    if (act === "toggle-prompt") { sh.showPrompt = !sh.showPrompt; renderSheet(); return; }
    if (act === "model") {
      sh.model = t.dataset.id;
      var mm = B.models().find(function (x) { return x.id === sh.model; });
      if (mm.resolutions && mm.resolutions.indexOf(sh.resolution) === -1) sh.resolution = mm.resolutions[0];
      renderSheet();
      return;
    }
    if (act === "res") { sh.resolution = t.dataset.res; renderSheet(); return; }
    if (act === "submit") {
      var model = B.models().find(function (x) { return x.id === sh.model; });
      if (B.shot().id !== shot.id) B.select(shot.id);
      var ok = B.runJob(shot.id, {
        cost: model.cost,
        label: "参考 " + ver.label + " 生成成片中 · " + model.name,
        delay: 2400,
        video: { kind: "final", model: model.id, resolution: sh.resolution, station: false, meta: { previs: ver.id, previsLabel: ver.label, finalPrompt: sh.prompt + "\n\n" + APPENDIX } },
        done: function (entry) { toast(entry.label + " 生成完成 · 参考 " + ver.label); }
      });
      if (ok) { closeSheet(); close(); toast("成片已提交，在中控台时间轴查看"); }
    }
  }

  document.addEventListener("input", function (e) {
    var t = e.target;
    var key = t.dataset && t.dataset.pvInput;
    if (!key) return;
    if (key === "final" || key === "map-outfit") {
      var sh = sheetOf(shotById(ui.sheetShot), verById(ui.sheetShot, ui.sheetVer));
      if (key === "final") { sh.prompt = t.value; sh.dirty = true; }
      else sh.mapping[Number(t.dataset.i)].outfit = t.value;
      return;
    }
    var shot = curShot();
    var cfg = cfgOf(shot);
    if (key === "draft") cfg.draft = t.value;
    if (key === "prompt") {
      cfg.prompt = t.value;
      if (!cfg.source) cfg.source = "手动编辑";
      else if (cfg.source.indexOf("手动编辑") < 0) cfg.source += "后手动编辑";
      $("#pv-pstatus").innerHTML = pstatusHtml(shot);
      var btn = $('[data-pv="plist"]');
      var cur = promptById(shot, cfg.promptVer);
      if (btn) btn.textContent = (cur ? cur.id : "—") + (promptDirty(shot) ? " · 已修改" : "") + " · 共 " + promptsOf(shot).length + " 版 ▾";
    }
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    var key = t.dataset && t.dataset.pvInput;
    if (!key) return;
    if (key === "shot") { setPlaying(false); open(t.value); return; }
    if (key === "blender") {
      cfgOf(curShot()).blender = t.value;
      if (t.value === "upload") toast("演示：选择 .blend 文件");
      return;
    }
    if (key === "map-char" || key === "map-outfit") {
      var shot = shotById(ui.sheetShot);
      var ver = verById(shot.id, ui.sheetVer);
      var sh = sheetOf(shot, ver);
      var row = sh.mapping[Number(t.dataset.i)];
      if (key === "map-char") {
        row.char = t.value;
        var c = B.charById(t.value);
        row.outfit = c && c.look ? c.look.replace(/-/g, "、") : "";
      }
      if (!sh.dirty) sh.prompt = buildFinalPrompt(shot, ver, sh.mapping);
      renderSheet();
      if (sh.dirty) toast("提示词已手动修改过，没有自动覆盖；可在提示词里同步调整");
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.isComposing && e.target.id === "pv-draft") {
      e.preventDefault();
      var shot = curShot();
      var ver = selVer(shot);
      if (ver) edit(shot, ver);
      return;
    }
    if (e.key === "Escape" && !e.isComposing) {
      if (ui.sheetVer) closeSheet();
      else if (ui.open) close();
      else if (ui.historyOpen) closeHistory();
    }
  });
  document.addEventListener("workspace:render", function () { renderHistory(); });

  /* ---------- 演示数据：片段 1 已有提示词 P1、P2 和一棵白模版本树 ---------- */

  function seedDemo() {
    var shot = B.shots()[0];
    if (!shot || previsList(shot.id).length) return;
    var now = Date.now();
    var p1 = savePrompt(shot, buildPrevisPrompt(shot, "struct"), "struct", "从分镜自动转写", now - 55 * 60000);
    var lead = charsOf(shot)[0];
    var p2 = savePrompt(shot, p1.text + "\n\n六、补充\n" + (lead ? lead.name : "主角") + "入场放慢，停车后先停顿 1 秒再下车；最后一个分镜改为缓慢环绕。", "struct", "手动编辑", now - 35 * 60000);
    var refs = cfgOf(shot).refs.slice();
    function add(label, base, note, minutes, p, attach) {
      return B.addVersion(shot.id, {
        kind: "previs", model: tierModel("flash").id, resolution: "", station: false, label: label, silent: true, createdAt: now - minutes * 60000,
        meta: { tier: "flash", base: base, note: note, attach: !!attach, prompt: p.text, promptVer: p.id, refs: refs, blender: "none" }
      });
    }
    var v1 = add("白模 v1", null, "按提示词 P1 生成", 52, p1);
    var v2 = add("白模 v2", v1.id, "把 0–3 秒的人物方向转向左边，并且走得快一点", 40, p1, true);
    add("白模 v3", null, "按提示词 P2 生成", 31, p2);
    var v4 = add("白模 v4", v2.id, "分镜 2 机位再低一点，人物离墓碑近一些", 22, p1);
    var sh = sheetOf(shot, v4);
    B.addVersion(shot.id, {
      kind: "final", model: "seedance-2.0", resolution: "720P", station: false, silent: true, createdAt: now - 12 * 60000,
      meta: { previs: v4.id, previsLabel: v4.label, finalPrompt: sh.prompt + "\n\n" + APPENDIX }
    });
  }

  window.Previs = { open: open, generateFromRef: generateFromRef, thumbHtml: thumbHtml, openHistory: openHistory };
  seedDemo();
  B.rerender();
})();
