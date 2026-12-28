// 渲染用的基础样式与运行时脚本
// 编辑器画布、预览、导出 ZIP 三处共用，保证「所见 = 所导」

/** 元素级样式（编辑器与导出通用） */
export const STAGE_CSS = `
.mk-it{position:absolute;left:0;top:0;transform-origin:50% 50%;}
.mk-an{width:100%;height:100%;transform-origin:50% 50%;}
.mk-text{width:100%;height:100%;white-space:pre-wrap;word-break:break-word;}
.mk-text p{margin:0;}
.mk-pic{width:100%;height:100%;background-repeat:no-repeat;}
.mk-shape{width:100%;height:100%;box-sizing:border-box;}
/* 动画延迟期间保持 0% 状态（与原作一致） */
.mk-page .mk-an[data-a]{animation-fill-mode:both;}
`;

/** 整页/视口样式（预览与导出用） */
export const VIEWPORT_CSS = `
html,body{margin:0;padding:0;height:100%;background:#000;overflow:hidden;
  -webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%;}
#mk-viewport{position:fixed;inset:0;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none;}
/* 舞台先在 CSS 里居中（脚本未跑时也居中，不会出现在右下角），
   脚本算出适配缩放后再淡入，打开过程只有一次很短的淡入，没有位移/拉伸 */
#mk-stage{position:absolute;left:50%;top:50%;transform-origin:center center;
  transform:translate(-50%,-50%) scale(1);
  opacity:0;transition:opacity .18s ease;
  background:#fff;will-change:transform,opacity;overflow:hidden;}
#mk-stage.mk-ready{opacity:1;}
.mk-page{position:absolute;left:0;top:0;overflow:hidden;
  transform:translateY(0);transition:transform .55s cubic-bezier(.22,.61,.36,1);
  backface-visibility:hidden;will-change:transform;}
.mk-page[data-state="after"]{transform:translateY(100%);}
.mk-page[data-state="before"]{transform:translateY(-100%);}
.mk-page[data-state="current"]{transform:translateY(0);}
/* 首尾循环后归位时临时关掉过渡，避免整叠页面一起滑动 */
#mk-stage.mk-noanim .mk-page{transition:none !important;}
/* 首屏准备阶段：入场元素先隐藏，等字体/图片就绪后再播放动画（打开就是空白页） */
#mk-viewport.mk-wait .mk-page .mk-an[data-a]{opacity:0;}
#mk-viewport.mk-wait #mk-more{opacity:0;}
#mk-progress{position:absolute;right:3px;top:50%;width:2px;height:42px;margin-top:-21px;
  background:rgba(0,0,0,.12);border-radius:2px;overflow:hidden;pointer-events:none;}
#mk-progress i{display:block;width:100%;height:0;background:rgba(0,0,0,.45);
  transition:height .35s ease;}
#mk-music{position:fixed;left:0;top:0;width:34px;height:34px;border-radius:50%;
  border:0;padding:0;background:rgba(0,0,0,.28);color:#fff;font-size:16px;line-height:34px;
  cursor:pointer;z-index:99;display:flex;align-items:center;justify-content:center;
  transition:left .2s ease,top .2s ease;}
#mk-music .mk-note{
  display:block;line-height:1;
  /* 一直挂着动画，用 play-state 控制：暂停时停在当前角度，继续时接着转 */
  animation:mk-spin 3.2s linear infinite;
  animation-play-state:paused;
}
#mk-music.playing .mk-note{animation-play-state:running;}
#mk-music:not(.playing) .mk-note{opacity:.7;}
@keyframes mk-spin{to{transform:rotate(360deg)}}
/* 底部「还有内容，上滑」提示 */
#mk-more{position:fixed;left:0;top:0;z-index:98;pointer-events:none;
  transform:translateX(-50%);
  display:flex;flex-direction:column;align-items:center;gap:1px;
  color:rgba(0,0,0,.5);
  text-shadow:0 1px 2px rgba(255,255,255,.7);
  transition:opacity .25s ease;}
#mk-more.hidden{opacity:0;}
#mk-more i{display:block;width:10px;height:10px;box-sizing:border-box;
  border-left:2px solid currentColor;border-top:2px solid currentColor;
  transform:rotate(45deg);
  animation:mk-arrow 1.5s ease-in-out infinite;}
#mk-more i:nth-child(2){margin-top:-5px;opacity:.55;animation-delay:.18s;}
#mk-more b{font-size:11px;font-weight:400;letter-spacing:.08em;
  padding:2px 8px;border-radius:10px;
  background:rgba(255,255,255,.72);
  box-shadow:0 2px 8px rgba(16,24,40,.12);
  color:rgba(0,0,0,.55);}
@keyframes mk-arrow{
  0%,100%{transform:rotate(45deg) translate(0,0);opacity:.35;}
  50%{transform:rotate(45deg) translate(3px,-3px);opacity:1;}
}
`;

/**
 * 翻页 / 缩放 / 动画重播 / 音乐 的运行时脚本。
 * 依赖 DOM：#mk-stage > .mk-page > .mk-it > .mk-an[data-a]
 */
export const PAGE_RUNTIME_JS = `(function () {
  var stage = document.getElementById("mk-stage");
  var viewport = document.getElementById("mk-viewport");
  var bar = document.querySelector("#mk-progress i");
  var btn = document.getElementById("mk-music");
  var more = document.getElementById("mk-more");
  var pages = Array.prototype.slice.call(document.querySelectorAll(".mk-page"));
  var total = pages.length;
  var W = parseInt(stage.getAttribute("data-w"), 10);
  var H = parseInt(stage.getAttribute("data-h"), 10);
  var LOCK = 420;
  var current = 0;
  var animating = false;

  // 音乐按钮跟着“页面”走，而不是贴在窗口右边
  function placeMusic(s) {
    if (!btn) return;
    var pw = W * s;
    var ph = H * s;
    var left = (window.innerWidth - pw) / 2 + pw - 34 - 10;
    var top = (window.innerHeight - ph) / 2 + 10;
    btn.style.left = Math.max(6, Math.min(left, window.innerWidth - 40)) + "px";
    btn.style.top = Math.max(6, top) + "px";
  }

  // 底部“上滑继续”提示，同样锚定在作品页下方居中
  function placeMore(s) {
    if (!more) return;
    var pw = W * s;
    var ph = H * s;
    var left = (window.innerWidth - pw) / 2 + pw / 2;
    var top = (window.innerHeight - ph) / 2 + ph - 64;
    more.style.left = Math.max(20, Math.min(left, window.innerWidth - 20)) + "px";
    more.style.top = Math.max(6, Math.min(top, window.innerHeight - 40)) + "px";
  }

  function fit() {
    var vw = window.innerWidth || viewport.clientWidth || 0;
    var vh = window.innerHeight || viewport.clientHeight || 0;
    var s = Math.min(vw / W, vh / H);
    // iframe 刚插入时可能还没完成布局（宽高为 0），下一帧再算一次，避免整页缩成 0
    if (!s || !isFinite(s)) {
      requestAnimationFrame(fit);
      return;
    }
    stage.style.transform = "translate(-50%, -50%) scale(" + s + ")";
    // 位置/缩放算好后再淡入，避免用户看到“从角落拉过来”
    stage.classList.add("mk-ready");
    placeMusic(s);
    placeMore(s);
  }
  window.addEventListener("resize", fit);
  window.addEventListener("load", fit);
  window.addEventListener("orientationchange", function () { setTimeout(fit, 120); });
  if (window.ResizeObserver && viewport) new ResizeObserver(fit).observe(viewport);
  fit();
  requestAnimationFrame(fit);
  setTimeout(fit, 150);

  function playAnimations(page) {
    var nodes = page.querySelectorAll(".mk-an[data-a]");
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var cls = "animation_enter_" + el.getAttribute("data-a");
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
    }
  }

  function layout() {
    for (var i = 0; i < total; i++) {
      var p = pages[i];
      if (i === current) p.setAttribute("data-state", "current");
      else p.setAttribute("data-state", i < current ? "before" : "after");
      p.style.visibility = Math.abs(i - current) <= 1 ? "visible" : "hidden";
      p.style.zIndex = i === current ? 10 : i < current ? 1 : 20;
    }
    if (bar) bar.style.height = (((current + 1) / total) * 100).toFixed(2) + "%";
    // 最后一页不再提示“上滑”
    if (more) more.classList.toggle("hidden", current >= total - 1);
  }

  function apply(direct) {
    layout();
    if (direct) playAnimations(pages[current]);
    else setTimeout(function () { playAnimations(pages[current]); }, 90);
  }

  function goTo(target) {
    if (animating || total <= 1) return;
    var dir = target > current ? 1 : -1;
    var wrap = target < 0 || target >= total;
    target = ((target % total) + total) % total;
    if (target === current) return;

    animating = true;

    if (!wrap) {
      var prev0 = current;
      current = target;
      if (target > prev0) {
        pages[target].setAttribute("data-state", "after");
        pages[target].style.visibility = "visible";
        void pages[target].offsetHeight;
      }
      apply(false);
      setTimeout(function () {
        animating = false;
        for (var i = 0; i < total; i++) {
          if (Math.abs(i - current) > 1) pages[i].style.visibility = "hidden";
        }
      }, LOCK);
      return;
    }

    // 首尾循环：照常做“上一页滑出 / 下一页滑入”，结束后立刻把状态归位（不触发过渡）
    var prevIdx = current;
    var inPage = pages[target];
    var outPage = pages[prevIdx];
    inPage.setAttribute("data-state", dir > 0 ? "after" : "before");
    inPage.style.visibility = "visible";
    inPage.style.zIndex = 20;
    void inPage.offsetHeight;

    current = target;
    inPage.setAttribute("data-state", "current");
    outPage.setAttribute("data-state", dir > 0 ? "before" : "after");
    outPage.style.zIndex = 1;
    for (var j = 0; j < total; j++) {
      if (j !== target && j !== prevIdx) pages[j].style.visibility = "hidden";
    }
    if (bar) bar.style.height = (((current + 1) / total) * 100).toFixed(2) + "%";
    if (more) more.classList.toggle("hidden", current >= total - 1);
    setTimeout(function () { playAnimations(pages[current]); }, 90);

    setTimeout(function () {
      stage.classList.add("mk-noanim");
      layout();
      void stage.offsetWidth;
      stage.classList.remove("mk-noanim");
      animating = false;
    }, LOCK);
  }

  function next() { goTo(current + 1); }
  function prev() { goTo(current - 1); }

  var sy = 0, sx = 0, tracking = false;
  viewport.addEventListener("touchstart", function (e) {
    if (e.touches.length !== 1) return;
    sy = e.touches[0].clientY; sx = e.touches[0].clientX; tracking = true;
  }, { passive: true });
  viewport.addEventListener("touchend", function (e) {
    if (!tracking) return;
    tracking = false;
    var t = e.changedTouches[0];
    var dy = t.clientY - sy, dx = t.clientX - sx;
    if (Math.abs(dy) < 40 || Math.abs(dy) < Math.abs(dx)) return;
    dy < 0 ? next() : prev();
  }, { passive: true });

  var wheelLock = 0;
  viewport.addEventListener("wheel", function (e) {
    e.preventDefault();
    var now = Date.now();
    if (now < wheelLock || Math.abs(e.deltaY) < 8) return;
    wheelLock = now + LOCK;
    e.deltaY > 0 ? next() : prev();
  }, { passive: false });

  window.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown" || e.key === "PageDown" || e.key === " ") { e.preventDefault(); next(); }
    else if (e.key === "ArrowUp" || e.key === "PageUp") { e.preventDefault(); prev(); }
  });

  Array.prototype.forEach.call(document.querySelectorAll(".mk-pic"), function (el) {
    var bg = getComputedStyle(el).backgroundImage;
    var m = bg && bg.match(/url\\("?([^")]+)"?\\)/);
    if (m) { var img = new Image(); img.src = m[1]; }
  });

  // 背景音乐：打开就尝试播放；被浏览器自动播放策略拦下时，首次触摸/点击会再试
  var audio = document.getElementById("mk-audio");
  function mark(on) { if (btn) btn.classList.toggle("playing", !!on); }
  function startMusic() {
    if (!audio || !audio.paused) return;
    audio.volume = 0.6;
    audio.play().then(function () { mark(true); }).catch(function () { mark(false); });
  }
  function toggle() {
    if (!audio) return;
    if (audio.paused) startMusic();
    else { audio.pause(); mark(false); }
  }
  function autoplay(e) {
    // 点音乐按钮本身由按钮自己处理，避免 pointerdown 先播、click 又立刻暂停
    if (e && e.target && e.target.closest && e.target.closest("#mk-music")) return;
    startMusic();
  }
  if (btn) btn.addEventListener("click", function (e) { e.stopPropagation(); toggle(); });
  if (audio) {
    viewport.addEventListener("touchstart", autoplay, { passive: true, once: true });
    viewport.addEventListener("pointerdown", autoplay, { once: true });
    audio.addEventListener("play", function () { mark(true); });
    audio.addEventListener("pause", function () { mark(false); });
    // 默认播放：页面就绪后立刻尝试（iframe 带 allow=autoplay、Electron、已授权站点会直接响）
    startMusic();
    window.addEventListener("load", startMusic);
    setTimeout(startMusic, 80);
  }

  // 首屏：先把页面摆好（不触发翻页过渡），画面保持“空白”，
  // 等字体 + 第一页图片就绪后再播放第一页入场动画
  layout();
  var firstPlayed = false;
  function startFirst() {
    if (firstPlayed) return;
    firstPlayed = true;
    var go = function () {
      if (viewport) viewport.classList.remove("mk-wait");
      playAnimations(pages[current]);
    };
    // 等舞台淡入完成后再播动画：先看到居中的空白页，然后才开始出场
    if (!stage) return go();
    if (parseFloat(getComputedStyle(stage).opacity) >= 0.999) return go();
    var done = false;
    var finish = function (e) {
      if (e && e.propertyName && e.propertyName !== "opacity") return;
      if (done) return;
      done = true;
      stage.removeEventListener("transitionend", finish);
      go();
    };
    stage.addEventListener("transitionend", finish);
    setTimeout(finish, 300);
  }

  function waitFirstReady() {
    var jobs = [];
    if (document.fonts && document.fonts.ready) jobs.push(document.fonts.ready);
    var nodes = pages[0] ? pages[0].querySelectorAll(".mk-pic") : [];
    for (var i = 0; i < nodes.length; i++) {
      var bg = getComputedStyle(nodes[i]).backgroundImage;
      var m = bg && bg.match(/url\\("?([^")]+)"?\\)/);
      if (!m) continue;
      jobs.push(new Promise(function (resolve) {
        var im = new Image();
        im.onload = im.onerror = function () { resolve(); };
        im.src = m[1];
      }));
    }
    var all = Promise.all(jobs);
    // 最多等 1.2s，网络慢时也不至于一直空白
    return Promise.race([all, new Promise(function (r) { setTimeout(r, 1200); })]);
  }

  waitFirstReady().then(startFirst);
  window.addEventListener("load", function () { waitFirstReady().then(startFirst); });

  var s0 = Math.min(window.innerWidth / W, window.innerHeight / H) || 1;
  placeMusic(s0);
  placeMore(s0);
  window.__mk = { next: next, prev: prev, goTo: goTo, total: total };
})();`;
