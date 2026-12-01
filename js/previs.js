/* 白模预演（WAND-Vega-Previs-1.0）独立弹窗：
 * - 左：版本历史（本片段 + 其他片段的白模），可设为 / 替换片段引用的白模
 * - 中：播放选中的白模；导出 Blender 工程、下载 MP4
 * - 右：按 Flash / Pro / Lite 三档生成白模（直接引用分镜提示词，不可修改）
 * 白模不进视频时间轴，只出现在资产库「白模」里；用户自己引用到片段后，用中控台的「生成视频」参考白模出片
 */
(function () {
  var B = window.WorkspaceBridge;
  if (!B) return;

  var TIERS = {
    flash: { name: "Flash", eta: "3–5 分钟", blender: true, sub: "短剧推荐 · 快速定站位、走位和运镜" },
    pro: { name: "Pro", eta: "5–10 分钟", blender: true, sub: "复杂场景、精细打磨" },
    lite: { name: "Lite", eta: "约 2 分钟", blender: false, sub: "小空间对话、人物少" }
  };
  var COLOR_NAMES = {
    "#f5b83d": "亮黄", "#ff6f91": "粉红", "#4fc3f7": "天蓝", "#8bd17c": "草绿",
    "#c792ea": "浅紫", "#ff9f5a": "橙色", "#5ad1c8": "青绿"
  };
  var MAX_DUR = 60;
  var MIN_SEG = 1;
  var APPENDIX = "请以参考视频1作为主体站位、整体位移路径、进出场、机位、运镜、切镜和位移时序的参考，画面内容按文字描述重新生成。参考视频里的简化占位体只表示位置与体量，成片里每一个都重建为完整真人；参考视频不提供身体动作、姿态或表演。最终画面是全新的真实影像，不是把参考视频重新上色，也不是视频编辑。画面里不出现任何圆柱、胶囊、圆点、色块、木棍、占位标记或白模材质。";
  var CUBE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8 13.6 5v6L8 14.2 2.4 11V5Z M2.4 5 8 8.2 13.6 5 M8 8.2v6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
  var LOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';

  var cfgs = {};
  var ui = { open: false, shotId: null, sel: null, job: null, playing: false, playFrom: 0, raf: 0, seg: 0, lastShot: null, others: false, historyOpen: false, expanded: {} };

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
  function storyText(shot) {
    return String(shot.prompt || "").split("\n").map(function (line) {
      return names(line.replace(/\{t:([\d.]+)\}/g, "（$1 秒）"));
    }).filter(Boolean).join("\n");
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
  function refImages(shot) {
    return scenesOf(shot).filter(function (s) { return s.image; }).map(function (s) { return "s:" + s.key; })
      .concat(charsOf(shot).filter(function (c) { return c.image; }).map(function (c) { return "c:" + c.id; }))
      .slice(0, 6);
  }
  function canvasText() { return B.ratio() === "16:9" ? "横屏 1280×720" : "竖屏 720×1280"; }

  /* 分镜提示词 → WAND 结构化白模提示词（后台转写，用户只看到分镜原文） */
  function buildPrevisPrompt(shot) {
    var segs = segmentsOf(shot);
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
  function mappingOf(shot) {
    return pawnsOf(shot).map(function (p) {
      var c = B.charById(p.id);
      return { color: p.color, char: p.id, pos: p.pos, outfit: c && c.look ? c.look.replace(/-/g, "、") : "" };
    });
  }

  /* ---------- 版本 ---------- */

  function cfgOf(shot) {
    if (!cfgs[shot.id]) cfgs[shot.id] = { tier: "flash" };
    return cfgs[shot.id];
  }
  function previsList(shotId) { return B.versions(shotId).filter(function (v) { return v.kind === "previs"; }); }
  function verById(shotId, id) { return B.versions(shotId).find(function (v) { return v.id === id; }) || null; }
  function byKey(key) {
    if (!key) return null;
    var p = key.split("/");
    var shot = shotById(p[0]);
    var ver = shot && verById(shot.id, p[1]);
    return ver ? { key: key, shot: shot, ver: ver } : null;
  }
  function keyName(item, shot) {
    return (item.shot.id === shot.id ? "" : B.segCode(item.shot) + " ") + item.ver.label;
  }
  function durationIssue(shot) {
    if (shot.duration > MAX_DUR) return "片段 " + shot.duration + "s，白模单次最长 " + MAX_DUR + "s";
    var short = segmentsOf(shot).filter(function (s) { return s.end - s.start < MIN_SEG; }).length;
    return short ? short + " 个分镜不足 1 秒" : "";
  }
  function nextLabel(shot) { return "白模 v" + (previsList(shot.id).length + 1); }
  function curShot() { return shotById(ui.shotId) || B.shot(); }
  function selItem(shot) { return byKey(ui.sel) || null; }

  /* ---------- 生成白模 / 参考白模生成视频 ---------- */

  function generate(shot) {
    var cfg = cfgOf(shot);
    var issue = durationIssue(shot);
    if (issue) { toast(issue); return; }
    if (ui.job) { toast("上一个白模还在生成，请稍候"); return; }
    var m = tierModel(cfg.tier);
    var cost = Math.ceil(m.rate * shot.duration);
    if (!B.spend(cost)) return;
    var label = nextLabel(shot);
    var tier = cfg.tier;
    setPlaying(false);
    ui.job = { shotId: shot.id, label: label, tier: tier };
    ui.sel = null;
    render();
    toast("已提交 " + label + " · " + TIERS[tier].name + " · " + cost + " 积分（实际约 " + TIERS[tier].eta + "）");
    setTimeout(function () {
      var entry = B.addVersion(shot.id, {
        kind: "previs", model: m.id, resolution: "", station: false, label: label, silent: true,
        meta: { tier: tier, note: "引用分镜提示词生成", prompt: buildPrevisPrompt(shot), refs: refImages(shot) }
      });
      ui.job = null;
      if (ui.shotId === shot.id) ui.sel = shot.id + "/" + entry.id;
      B.rerender();
      render();
      toast(label + " 已生成，已放入资产库「白模」，引用到片段后即可参考生成视频");
    }, 2600);
  }

  function generateFromRef(shotId, key, model, resolution) {
    var target = shotById(shotId);
    var item = byKey(key);
    if (!target || !item) { toast("引用的白模版本已不存在"); return false; }
    var same = item.shot.id === target.id;
    var label = keyName(item, target);
    return B.runJob(shotId, {
      cost: model.cost,
      label: "参考 " + label + " 生成视频中 · " + model.name,
      delay: 2400,
      video: {
        kind: "final", model: model.id, resolution: resolution, station: false,
        meta: { previs: same ? item.ver.id : null, previsLabel: label, finalPrompt: buildFinalPrompt(target, item.ver, mappingOf(target)) + "\n\n" + APPENDIX }
      },
      done: function (entry) { toast(entry.label + " 生成完成 · 参考 " + label); }
    });
  }

  function exportBlend(item) {
    if (!TIERS[item.ver.tier].blender) { toast("Lite 档只输出白模视频，没有 Blender 工程，可用 Flash / Pro 重新生成"); return; }
    toast("已导出 " + B.segCode(item.shot) + "_" + item.ver.label.replace(" ", "") + ".blend（含场景、人偶、相机和动画）");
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
    var id = shotId || B.shot().id;
    if (B.shot().id !== id) B.select(id);
    ui.open = true;
    ui.shotId = id;
    var list = previsList(id);
    var selKey = verId ? (verId.indexOf("/") > -1 ? verId : id + "/" + verId) : null;
    ui.sel = selKey || (list[0] ? id + "/" + list[0].id : null);
    if (selKey && selKey.split("/")[0] !== id) ui.others = true;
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
        "<small>" + shot.duration + "s · " + segs.length + " 个分镜 · " + charsOf(shot).length + " 名主体 · 先用几何人偶定站位、走位和运镜，生成后在资产库「白模」里引用到片段</small>" +
        '<button type="button" class="pv-close" data-pv="close" aria-label="关闭">×</button>' +
      "</header>" +
      '<div class="pv-studio-body">' +
        '<aside class="pv-col pv-versions">' + versionsHtml(shot) + "</aside>" +
        '<section class="pv-col pv-main">' + mainHtml(shot) + "</section>" +
        '<aside class="pv-col pv-setup">' + setupHtml(shot) + "</aside>" +
      "</div>";
  }

  /* 左栏：版本历史 */
  function vcard(item, shot) {
    var refKey = shot.previsRef;
    var isRef = refKey === item.key;
    var on = ui.sel === item.key;
    var tier = TIERS[item.ver.tier];
    var finals = B.versions(item.shot.id).filter(function (x) { return x.previs === item.ver.id; }).length;
    return '<div class="pv-vnode' + (on ? " on" : "") + (isRef ? " is-ref" : "") + '" role="button" tabindex="0" data-pv="sel" data-key="' + esc(item.key) + '" title="点击预览">' +
        '<span class="pv-vthumb">' + thumbHtml(item.shot) + "</span>" +
        '<span class="pv-vbody">' +
          '<span class="pv-vnode-top"><b>' + esc(keyName(item, shot).replace("白模 ", "")) + "</b>" +
            '<em class="pv-chip tier-' + item.ver.tier + '">' + tier.name + "</em>" +
            "<small>" + ago(item.ver.createdAt) + "</small></span>" +
          '<span class="pv-vnode-tags">' +
            (isRef ? '<i class="ref">当前引用</i>' : "") +
            (finals ? "<i>成片 " + finals + "</i>" : "") +
            "<i class=\"" + (tier.blender ? "" : "muted") + "\">" + (tier.blender ? "含 .blend" : "仅视频") + "</i>" +
          "</span>" +
          '<span class="pv-vnode-acts">' +
            (isRef ? '<button type="button" disabled>已引用</button>'
              : '<button type="button" data-pv="use-ref" data-key="' + esc(item.key) + '">' + (refKey && byKey(refKey) ? "替换引用" : "设为引用") + "</button>") +
          "</span>" +
        "</span>" +
      "</div>";
  }
  function versionsHtml(shot) {
    var mine = previsList(shot.id).map(function (v) { return { key: shot.id + "/" + v.id, shot: shot, ver: v }; });
    var others = [];
    B.shots().forEach(function (s) {
      if (s.id === shot.id) return;
      previsList(s.id).forEach(function (v) { others.push({ key: s.id + "/" + v.id, shot: s, ver: v }); });
    });
    var ref = byKey(shot.previsRef);
    var job = ui.job && ui.job.shotId === shot.id
      ? '<div class="pv-vnode is-job"><span class="pv-vthumb"><i class="pv-spin sm"></i></span><span class="pv-vbody"><span class="pv-vnode-top"><b>' + esc(ui.job.label.replace("白模 ", "")) + '</b><em class="pv-chip tier-' + ui.job.tier + '">' + TIERS[ui.job.tier].name + "</em><small>生成中…</small></span></span></div>"
      : "";
    return '<div class="pv-col-head"><b>版本历史</b><small>' + mine.length + " 个</small></div>" +
      '<p class="pv-col-tip">' + (ref ? "当前片段引用 <b>" + esc(keyName(ref, shot)) + "</b>，可换成其他版本" : "当前片段还没引用白模，点「设为引用」或在资产库里引用后，中控台生成视频时按白模站位和运镜出片") + "</p>" +
      '<div class="pv-vlist">' + job +
        (mine.length ? mine.map(function (it) { return vcard(it, shot); }).join("") : (job ? "" : '<p class="pv-empty">还没有白模，在右侧选档位后生成</p>')) +
        (others.length ? '<button type="button" class="pv-group" data-pv="others">' + (ui.others ? "▾" : "▸") + " 其他片段的白模 <small>" + others.length + "</small></button>" +
          (ui.others ? others.map(function (it) { return vcard(it, shot); }).join("") : "") : "") +
      "</div>";
  }

  /* 中栏：预览 + 导出 */
  function mainHtml(shot) {
    var item = selItem(shot);
    var land = B.ratio() === "16:9";
    if (ui.job && ui.job.shotId === shot.id && !item) {
      return '<div class="pv-stage-wrap"><div class="pv-frame' + (land ? " is-land" : "") + '"><div class="pv-loading"><i class="pv-spin"></i><b>' + esc(ui.job.label) + " 生成中</b><small>" + TIERS[ui.job.tier].name + " · 实际约 " + TIERS[ui.job.tier].eta + "，可以先关闭弹窗，生成完会放入资产库</small></div></div></div>";
    }
    if (!item) {
      return '<div class="pv-stage-wrap"><div class="pv-frame is-empty' + (land ? " is-land" : "") + '"><div class="pv-loading">' + CUBE + "<b>还没有白模</b><small>在右侧选择档位，直接引用分镜提示词生成</small></div></div></div>";
    }
    var blend = TIERS[item.ver.tier].blender;
    return '<div class="pv-stage-wrap"><div class="pv-frame' + (land ? " is-land" : "") + '">' + stageHtml(item.shot, item.ver, shot) + "</div></div>" +
      '<div class="pv-acts">' +
        '<button type="button" class="pv-btn" data-pv="blend"' + (blend ? "" : ' disabled title="Lite 档只输出白模视频，没有 Blender 工程"') + ">导出 Blender 工程</button>" +
        '<button type="button" class="pv-btn" data-pv="mp4">下载 MP4</button>' +
        (blend ? "" : '<span class="pv-hint">Lite 档没有 Blender 工程，需要的话用 Flash / Pro 重新生成</span>') +
      "</div>";
  }

  function stageHtml(src, ver, shot) {
    var segs = segmentsOf(src);
    if (ui.lastShot !== ver.id || ui.seg >= segs.length) { ui.seg = 0; ui.lastShot = ver.id; }
    var no = parseInt(ver.label.replace(/\D/g, ""), 10) || 1;
    return '<div class="pv-world' + (ui.playing ? " is-playing" : "") + '" id="pv-world">' +
        '<div class="pv-floor"></div>' +
        '<div class="pv-block" style="left:56%;top:50%;width:16%;height:15%"></div>' +
        '<div class="pv-block" style="left:8%;top:55%;width:22%;height:6%"></div>' +
        '<div class="pv-block" style="left:78%;top:53%;width:20%;height:9%"></div>' +
        pawnsOf(src).map(function (p, i) {
          var shift = (no - 1) * 0.05 * (i % 2 ? -1 : 1);
          var top = 0.55 + (p.y - 0.6) * 0.55;
          return '<div class="pv-pawn' + (p.off ? " is-off" : "") + '" style="--c:' + p.color + ";left:" + ((p.x + shift) * 100).toFixed(1) + "%;top:" + (top * 100).toFixed(1) + '%"><i class="h"></i><i class="b"></i><i class="l"></i></div>';
        }).join("") +
      "</div>" +
      '<div class="pv-meta"><b>' + esc((src.id === shot.id ? "" : B.segCode(src) + " ") + ver.label) + "</b> · " + TIERS[ver.tier].name + " · " + ago(ver.createdAt) + "</div>" +
      '<button type="button" class="pv-play" data-pv="play" aria-label="播放白模">' + (ui.playing ? "❚❚" : "▶") + "</button>" +
      '<div class="pv-dock">' +
        '<div class="pv-caption" id="pv-caption">' + esc(captionOf(segs, ui.seg)) + "</div>" +
        '<div class="pv-segs" id="pv-segs">' + segs.map(function (s, i) {
          return '<button type="button" class="pv-seg' + (i === ui.seg ? " on" : "") + '" data-pv="seek" data-i="' + i + '" style="flex:' + (s.end - s.start) + '">S' + pad(i + 1) + "</button>";
        }).join("") + '<i class="pv-playhead" id="pv-playhead" style="left:' + (segs[ui.seg] ? segs[ui.seg].start / src.duration * 100 : 0) + '%"></i></div>' +
        '<div class="pv-legend">' + pawnsOf(src).map(function (p) {
          return '<span><i class="pv-dot" style="--c:' + p.color + '"></i>' + esc(p.name) + "</span>";
        }).join("") + "</div>" +
      "</div>";
  }

  /* 右栏：① 生成白模 ② 参考白模生成视频 */
  function setupHtml(shot) {
    var cfg = cfgOf(shot);
    var m = tierModel(cfg.tier);
    var issue = durationIssue(shot);
    var cost = Math.ceil(m.rate * shot.duration);
    return '<div class="pv-setup-scroll">' +
      '<section class="pv-card">' +
        '<div class="pv-card-head">生成白模</div>' +
        '<div class="pv-tiers">' + ["flash", "pro", "lite"].map(function (k) {
          var tm = tierModel(k);
          return '<button type="button" class="pv-tier' + (cfg.tier === k ? " on" : "") + '" data-pv="tier" data-tier="' + k + '"><b>' + TIERS[k].name + (k === "flash" ? "<em>推荐</em>" : "") + "</b>" +
            "<small>" + tm.rate + " 积分/秒 · " + TIERS[k].eta + "</small><small>" + (TIERS[k].blender ? "视频 + Blender 工程" : "仅视频，无工程") + "</small></button>";
        }).join("") + "</div>" +
        '<p class="pv-hint">' + esc(TIERS[cfg.tier].sub) + "</p>" +
        '<div class="pv-sec-head">分镜提示词<span class="pv-lock">' + LOCK + "直接引用分镜 · 不可修改</span></div>" +
        '<pre class="pv-story">' + esc(storyText(shot)) + "</pre>" +
        '<p class="pv-hint">要改内容请回中控台修改分镜，白模会按最新分镜生成。</p>' +
        '<div class="pv-card-foot">' +
          (issue ? '<span class="warn">' + esc(issue) + "</span>" : "<span>" + shot.duration + " 秒 × " + m.rate + " 积分</span>") +
          '<button type="button" class="pv-btn primary" data-pv="generate"' + (ui.job || issue ? " disabled" : "") + ">" + (ui.job ? "生成中…" : "生成白模 ✦" + cost) + "</button>" +
        "</div>" +
      "</section>" +
      '<p class="pv-hint pv-next">生成后自动放进资产库「白模」，在资产库点「引用」或拖到编辑区，再用中控台的「生成视频」参考白模出片。</p>' +
      "</div>";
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

  function paintPlay(src) {
    var head = $("#pv-playhead");
    var cap = $("#pv-caption");
    var world = $("#pv-world");
    if (!head || !cap || !world) { ui.playing = false; return; }
    var segs = segmentsOf(src);
    var t = Math.min(src.duration, (performance.now() - ui.playFrom) / 1000);
    var i = segs.findIndex(function (s) { return t >= s.start && t < s.end; });
    if (i < 0) i = segs.length - 1;
    ui.seg = i;
    head.style.left = (t / src.duration * 100) + "%";
    cap.textContent = captionOf(segs, i);
    $$("#pv-segs .pv-seg").forEach(function (b, k) { b.classList.toggle("on", k === i); });
    if (t >= src.duration) { setPlaying(false); ui.seg = 0; return; }
    if (ui.playing) ui.raf = requestAnimationFrame(function () { paintPlay(src); });
  }
  function setPlaying(on) {
    ui.playing = on;
    cancelAnimationFrame(ui.raf);
    var world = $("#pv-world");
    var btn = $('[data-pv="play"]');
    if (world) world.classList.toggle("is-playing", on);
    if (btn) btn.textContent = on ? "❚❚" : "▶";
  }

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
      '<p class="pv-history-tip">白模的版本在「白模预演」里查看；参考白模生成的视频会标出来源。</p>' +
      '<div class="pv-tree">' + (list.length ? list.map(function (v) {
        var on = cur && cur.id === v.id;
        var model = B.models().find(function (m) { return m.id === v.model; });
        var detail = v.finalPrompt;
        var kind = v.kind === "draft" ? { tag: "样片", cls: "draft" } : { tag: "成片", cls: "final" };
        return '<div class="pv-node' + (on ? " on" : "") + '"><div class="pv-node-card">' +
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
    if (e.target === $("#pv-studio")) { close(); return; }
    var t = e.target.closest("[data-pv]");
    if (!t || t.disabled) return;
    var act = t.dataset.pv;

    if (act === "close-history") { closeHistory(); return; }
    if (act === "h-select") { B.select(B.shot().id, t.dataset.v); return; }
    if (act === "h-previs") { closeHistory(); open(B.shot().id, t.dataset.v); return; }
    if (act === "h-detail") { ui.expanded[t.dataset.v] = !ui.expanded[t.dataset.v]; renderHistory(); return; }

    var shot = curShot();
    var cfg = cfgOf(shot);
    if (act === "close") { close(); return; }
    if (act === "sel") { setPlaying(false); ui.sel = t.dataset.key; render(); return; }
    if (act === "others") { ui.others = !ui.others; render(); return; }
    if (act === "use-ref") { B.setPrevisRef(t.dataset.key); render(); return; }
    if (act === "tier") { cfg.tier = t.dataset.tier; render(); return; }
    if (act === "generate") { generate(shot); return; }
    var item = selItem(shot);
    if (!item) return;
    if (act === "play") {
      if (ui.playing) { setPlaying(false); return; }
      var segs = segmentsOf(item.shot);
      ui.playFrom = performance.now() - (segs[ui.seg] ? segs[ui.seg].start : 0) * 1000;
      setPlaying(true);
      paintPlay(item.shot);
      return;
    }
    if (act === "seek") {
      setPlaying(false);
      ui.seg = Number(t.dataset.i);
      var list = segmentsOf(item.shot);
      $("#pv-caption").textContent = captionOf(list, ui.seg);
      $("#pv-playhead").style.left = (list[ui.seg].start / item.shot.duration * 100) + "%";
      $$("#pv-segs .pv-seg").forEach(function (b, k) { b.classList.toggle("on", k === ui.seg); });
      return;
    }
    if (act === "blend") { exportBlend(item); return; }
    if (act === "mp4") { toast("演示：下载 " + keyName(item, shot) + " · MP4"); }
  });

  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.dataset && t.dataset.pvInput === "shot") { setPlaying(false); open(t.value); }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.matches && e.target.matches('.pv-vnode[data-pv="sel"]')) { e.target.click(); return; }
    if (e.key === "Escape" && !e.isComposing) {
      if (ui.open) close();
      else if (ui.historyOpen) closeHistory();
    }
  });
  document.addEventListener("workspace:render", function () { renderHistory(); });

  /* ---------- 演示数据：片段 1 已有 4 个白模版本（含 Lite），v4 已生成过成片 ---------- */

  function seedDemo() {
    var shot = B.shots()[0];
    if (!shot || previsList(shot.id).length) return;
    var now = Date.now();
    function add(label, tier, minutes) {
      return B.addVersion(shot.id, {
        kind: "previs", model: tierModel(tier).id, resolution: "", station: false, label: label, silent: true, createdAt: now - minutes * 60000,
        meta: { tier: tier, note: "引用分镜提示词生成", prompt: buildPrevisPrompt(shot), refs: refImages(shot) }
      });
    }
    add("白模 v1", "lite", 52);
    add("白模 v2", "flash", 40);
    add("白模 v3", "pro", 31);
    var v4 = add("白模 v4", "flash", 22);
    B.addVersion(shot.id, {
      kind: "final", model: "seedance-2.0", resolution: "720P", station: false, silent: true, createdAt: now - 12 * 60000,
      meta: { previs: v4.id, previsLabel: v4.label, finalPrompt: buildFinalPrompt(shot, v4, mappingOf(shot)) + "\n\n" + APPENDIX }
    });
  }

  window.Previs = { open: open, generateFromRef: generateFromRef, thumbHtml: thumbHtml, openHistory: openHistory };
  seedDemo();
  B.rerender();
})();
