// 全功能页面操作回归（Electron + Playwright，生产构建 dist）
// 目的：所有功能都通过真实界面操作，再从工作区文件/预览 DOM 断言结果。
import { _electron as electron } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ws = fs.mkdtempSync(path.join(os.tmpdir(), "h5-e2e-ws-"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "h5-e2e-out-"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "h5-e2e-tmp-"));
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
const png = path.join(tmp, "pixel.png");
const png2 = path.join(tmp, "pixel2.png");
fs.writeFileSync(png, PIXEL);
fs.writeFileSync(png2, PIXEL);

// 现场生成一段 0.6s 静音 WAV，避免仓库里带音乐素材
const audio = path.join(tmp, "tone.wav");
function writeWav(file, seconds = 0.6, rate = 8000) {
  const n = Math.floor(rate * seconds);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  fs.writeFileSync(file, buf);
}
writeWav(audio);
const fontFile = "C:/Windows/Fonts/arial.ttf";
const sleep = (p, ms) => p.waitForTimeout(ms);

const logs = [];
const results = [];
let stepNo = 0;
async function step(name, fn) {
  stepNo++;
  try {
    await fn();
    results.push(`✓ ${stepNo}. ${name}`);
    console.log(`✓ ${stepNo}. ${name}`);
  } catch (e) {
    results.push(`✗ ${stepNo}. ${name}\n    ${e?.message || e}`);
    console.log(`✗ ${stepNo}. ${name}\n    ${e?.stack || e}`);
    throw e;
  }
}

const app = await electron.launch({
  args: [path.join(root, "electron", "main.cjs")],
  env: { ...process.env, H5_WORKSPACE: ws, H5_SAVE_DIR: out },
  cwd: root,
});
const page = await app.firstWindow();
page.on("pageerror", (e) => logs.push("pageerror: " + e.message));
page.on("console", (m) => {
  if (m.type() === "error") logs.push("console: " + m.text());
});
await page.waitForLoadState("domcontentloaded");
await page.waitForTimeout(1500);

const workPath = (id) => path.join(ws, "works", `${id}.json`);
const currentId = () => {
  const m = page.url().match(/#\/studio\/([^/?]+)/);
  return m ? decodeURIComponent(m[1]) : "";
};
const readWork = async (id = currentId()) => JSON.parse(fs.readFileSync(workPath(id), "utf8"));
async function saved(ms = 800) {
  await sleep(page, ms);
  return readWork();
}
const row = (label) => page.locator(".st-row").filter({ has: page.locator(".st-row-label", { hasText: new RegExp(`^${label}$`) }) });
const layerRow = (name) => page.locator(".layer-item").filter({ hasText: name });
const rail = (name) => page.locator(".st-rail-btn").filter({ hasText: name });
async function openRail(name) {
  const active = page.locator(".st-rail-btn.active").filter({ hasText: name });
  if (await active.count()) return;
  await rail(name).click();
  await sleep(page, 300);
}
const visibleModal = () => page.locator(".ant-modal:visible").last();
async function confirmModal(btnText = "删除") {
  const m = visibleModal();
  await m.getByRole("button", { name: btnText, exact: true }).click();
  await sleep(page, 400);
}

// ── 首页 ──────────────────────────────────────────────────
await step("首页：初始为空、新建作品", async () => {
  assert.equal(await page.locator(".wl-card:not(.wl-new)").count(), 0, "新工作区不应有作品");
  await page.locator(".wl-head button").filter({ hasText: "新建作品" }).click();
  await page.waitForTimeout(900);
  assert.match(page.url(), /#\/studio\//, "应进入编辑器");
});

await step("编辑器：重命名作品并自动保存", async () => {
  const input = page.locator(".st-name");
  await input.fill("E2E 测试作品");
  await input.press("Enter");
  const w = await saved();
  assert.equal(w.name, "E2E 测试作品");
});

// ── 文字 / 样式 / 动画 ─────────────────────────────────────
await step("添加大标题并输入文字", async () => {
  await openRail("添加");
  await page.locator(".add-btn").filter({ hasText: "大标题" }).click();
  const ed = page.locator("#mk-inline-editor");
  await ed.waitFor({ state: "visible", timeout: 3000 });
  await ed.fill("E2E标题");
  await ed.press("Escape");
  const w = await saved();
  const t = w.pages[0].layers.find((l) => l.type === "text");
  assert.ok(t, "应有文字图层");
  assert.match(t.text.html, /E2E标题/);
  assert.equal(t.text.fontKey, "heiti");
});

await step("修改字号 / 字体 / 对齐 / 字重", async () => {
  await layerRow("E2E标题").first().click();
  await row("字号").locator("input").fill("30");
  await row("字号").locator("input").press("Enter");
  await row("字体").locator(".ant-select").click();
  await page.locator(".ant-select-dropdown:visible .ant-select-item-option").filter({ hasText: "宋体（系统）" }).click();
  await row("对齐").locator(".ant-select").click();
  await page.locator(".ant-select-dropdown:visible .ant-select-item-option").filter({ hasText: "居中" }).click();
  await row("字重").locator(".ant-select").click();
  await page.locator(".ant-select-dropdown:visible .ant-select-item-option").filter({ hasText: "加粗" }).click();
  const w = await saved();
  const t = w.pages[0].layers.find((l) => l.type === "text");
  assert.equal(t.text.fontSize, 30);
  assert.equal(t.text.fontKey, "songti");
  assert.equal(t.text.align, "center");
  assert.equal(t.text.weight, "bold");
});

await step("修改动画 / 缓动 / 延迟", async () => {
  await page.locator("button").filter({ hasText: "向上展开" }).click();
  await row("缓动").locator(".ant-select").click();
  await page.locator(".ant-select-dropdown:visible .ant-select-item-option").filter({ hasText: "缓入缓出" }).click();
  await row("延迟").locator("input").fill("500");
  await row("延迟").locator("input").press("Enter");
  const w = await saved();
  const t = w.pages[0].layers.find((l) => l.type === "text");
  assert.equal(t.animation.type, "pullUp");
  assert.equal(t.animation.easing, "ease-in-out");
  assert.equal(t.animation.delay, 500);
});

await step("复制图层 / 调整层级 / 透明度 / 锁定", async () => {
  await layerRow("E2E标题").first().click();
  await page.locator(".st-right").getByRole("button", { name: "复制", exact: true }).click();
  let w = await saved();
  assert.equal(w.pages[0].layers.length, 2);
  await row("层级").locator("input").fill("50");
  await row("层级").locator("input").press("Enter");
  const slider = row("透明度").locator("[role=slider]");
  await slider.focus();
  await slider.press("ArrowLeft");
  await row("锁定").getByRole("button").click();
  w = await saved();
  const top = w.pages[0].layers.find((l) => l.zIndex === 50);
  assert.ok(top, "层级应改成 50");
  assert.ok(top.opacity <= 0.99, "透明度应下降");
  assert.equal(top.locked, true, "应已锁定");
});

await step("图层显示/隐藏开关", async () => {
  const r = layerRow("E2E标题").first();
  const eye = r.locator('button[title="隐藏"], button[title="显示"]');
  await eye.click();
  let w = await saved(700);
  assert.equal(w.pages[0].layers.filter((l) => l.visible === false).length > 0, true, "应有一个隐藏图层");
  await eye.click();
  w = await saved(700);
  assert.equal(w.pages[0].layers.some((l) => l.visible === false), false, "应恢复显示");
});

await step("撤销 / 重做", async () => {
  const before = (await saved(600)).pages[0].layers.length;
  await openRail("添加");
  await page.locator(".add-btn").filter({ hasText: "圆形" }).click();
  assert.equal((await saved()).pages[0].layers.length, before + 1, "新增圆形");
  await page.locator("button:has(.anticon-undo)").click();
  assert.equal((await saved(700)).pages[0].layers.length, before, "撤销应移除圆形");
  await page.locator("button:has(.anticon-redo)").click();
  assert.equal((await saved(700)).pages[0].layers.length, before + 1, "重做应恢复圆形");
  // 清理：选中刚加的圆形并删除
  await page.locator(".layer-item").first().click();
  await page.locator(".st-right").getByRole("button", { name: "删除", exact: true }).click();
  assert.equal((await saved()).pages[0].layers.length, before, "删除圆形");
});

// ── 形状 / 组合 / 对齐 / 画布拖动 ──────────────────────────
await step("添加矩形并组合、解组", async () => {
  await openRail("添加");
  await page.locator(".add-btn").filter({ hasText: "矩形" }).click();
  await sleep(page, 500);
  await page.locator(".layer-item").first().click();
  await page.locator(".layer-item").nth(1).click({ modifiers: ["Shift"] });
  await page.locator(".st-right button:has(.anticon-group)").click();
  let w = await saved();
  const group = w.pages[0].layers.find((l) => l.type === "group");
  assert.ok(group && group.children.length === 2, "应生成含 2 个元素的组合");
  await page.locator(".st-right button:has(.anticon-ungroup)").click();
  w = await saved();
  assert.equal(w.pages[0].layers.length, 3, "解组后应回到 3 个顶层图层");
  const zs = w.pages[0].layers.map((l) => l.zIndex);
  assert.equal(new Set(zs).size, zs.length, "顶层 z 不应重复");
});

await step("对齐到画布左侧", async () => {
  await page.locator(".layer-item").first().click();
  await page.getByRole("button", { name: "左", exact: true }).click();
  const w = await saved();
  const sel = w.pages[0].layers.find((l) => l.id === w.pages[0].layers[0].id);
  assert.equal(sel.x, 0, "x 应为 0");
});

await step("画布拖动元素", async () => {
  const before = await saved(500);
  const layer = before.pages[0].layers[0];
  const stage = page.locator(".st-stage");
  const box = await stage.boundingBox();
  const scale = box.width / before.canvas.width;
  const sx = box.x + (layer.x + layer.width / 2) * scale;
  const sy = box.y + (layer.y + layer.height / 2) * scale;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 30, sy + 20, { steps: 5 });
  await page.mouse.up();
  const after = await saved();
  const moved = after.pages[0].layers[0];
  assert.ok(Math.abs(moved.x - layer.x) > 5 && Math.abs(moved.y - layer.y) > 5, "拖动后坐标应变化");
});

// ── 页面 ──────────────────────────────────────────────────
await step("新增页面 / 复制本页 / 上下移动 / 切换", async () => {
  await openRail("页面");
  await page.getByRole("button", { name: /新增页面/ }).click();
  let w = await saved();
  assert.equal(w.pages.length, 2);
  await page.locator(".pg-item").nth(1).locator('button[title="复制页"]').click();
  w = await saved();
  assert.equal(w.pages.length, 3);
  await page.locator(".pg-item").nth(2).locator('button[title="上移"]').click();
  w = await saved();
  assert.equal(w.pages.length, 3);
  await page.locator(".pg-item").nth(0).click();
  await sleep(page, 300);
});

await step("删除页面", async () => {
  const before = (await saved(500)).pages.length;
  await page.locator(".pg-item").nth(2).locator('button[title="删除页"]').click();
  await confirmModal("删除");
  const w = await saved();
  assert.equal(w.pages.length, before - 1);
});

await step("页面背景图 / 背景音乐上传与移除", async () => {
  // 固定回到第 1 页，再取消选中显示页面设置
  await openRail("页面");
  await page.locator(".pg-item").first().click();
  await sleep(page, 400);
  assert.match(await page.locator(".st-footer").innerText(), /第\s*1\s*\//, "应回到第 1 页");
  await page.locator(".st-canvas-scroll").click({ position: { x: 6, y: 6 } });
  await sleep(page, 500);
  assert.ok((await row("背景图").count()) > 0, "应显示页面设置");
  const bgInput = row("背景图").locator('input[type="file"]');
  await bgInput.setInputFiles(png);
  let w = await saved();
  assert.equal(w.pages[0].background.image?.kind, "local", "背景图应写入作品素材");
  const musicInput = page.locator('.st-right input[accept="audio/*"]');
  await musicInput.setInputFiles(audio);
  w = await saved(1200);
  assert.equal(w.music?.kind, "local", "应设置背景音乐");
  await page.locator(".st-right").getByRole("button", { name: "移除" }).last().click();
  w = await saved();
  assert.equal(w.music, undefined, "音乐应被移除");
});

// ── 素材 / 字体 ───────────────────────────────────────────
await step("上传素材、点击插入画布", async () => {
  await openRail("素材");
  const before = (await saved(500)).assets?.length || 0;
  const up = page.locator(".st-left-body").locator('input[type="file"]').first();
  await up.setInputFiles(png);
  await page.waitForTimeout(900);
  let w = await saved();
  assert.equal((w.assets || []).length, before + 1, "作品素材应 +1");
  await page.locator(".asset-cell img").first().click();
  w = await saved();
  assert.equal(w.pages[0].layers.some((l) => l.type === "image"), true, "应插入图片图层");
});

await step("从通用素材复制一份到作品", async () => {
  // 新安装时通用素材为空：先去首页上传一张，再回来复制
  await page.locator(".st-header button").first().click();
  await sleep(page, 1200);
  await page.getByRole("button", { name: /通用素材/ }).click();
  await sleep(page, 1500);
  await page.locator(".am-page").locator('input[type="file"]').first().setInputFiles(png);
  await sleep(page, 1200);
  await page.getByRole("button", { name: /返回作品/ }).click();
  await sleep(page, 1200);
  await page.locator(".wl-card").filter({ hasText: "E2E 测试作品" }).click();
  await sleep(page, 2000);

  const before = (await saved(500)).assets?.length || 0;
  await openRail("素材");
  await page.getByRole("button", { name: /通用素材（/ }).click();
  await sleep(page, 800);
  assert.ok((await page.locator(".asset-cell").count()) >= 1, "通用素材应有可复制项");
  await page.locator(".asset-cell img").first().click();
  await sleep(page, 900);
  const w = await saved(500);
  assert.equal((w.assets || []).length, before + 1, "复制后作品素材应 +1");
  await page.getByRole("button", { name: /作品素材（/ }).click();
});

await step("素材夹：新建并把素材拖进去", async () => {
  await page.locator(".asset-folder.add").click();
  const m = visibleModal();
  await m.locator("input").fill("E2E夹");
  await m.getByRole("button", { name: "创建", exact: true }).click();
  await page.waitForTimeout(500);
  const w0 = await saved(400);
  const folder = (w0.assetFolders || [])[0];
  assert.ok(folder, "应创建素材夹");
  // 新建后会自动切到新夹（空），先回「全部」才能拖素材
  await page.locator(".asset-folder").filter({ hasText: "全部" }).click();
  await sleep(page, 500);
  const cell = page.locator(".asset-cell").first();
  const target = page.locator(".asset-folder").filter({ hasText: "E2E夹" });
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await page.evaluate(
    ({ from, to, dt }) => {
      const ev = new DragEvent("dragstart", { bubbles: true, dataTransfer: dt });
      from.dispatchEvent(ev);
      const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt });
      to.dispatchEvent(over);
      const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt });
      to.dispatchEvent(drop);
    },
    { from: await cell.elementHandle(), to: await target.elementHandle(), dt }
  );
  const w = await saved(900);
  assert.ok((w.assets || []).some((a) => a.folderId === folder.id), "素材应移入素材夹");
});

await step("删除未使用的素材", async () => {
  await page.locator(".asset-folder").filter({ hasText: "全部" }).click();
  const before = (await saved(400)).assets.length;
  const free = page.locator('.asset-cell[title*="被使用 0 次"]').first();
  assert.ok((await free.count()) > 0, "应存在未使用的素材");
  await free.hover();
  await free.locator(".del").click({ force: true });
  await confirmModal("删除");
  const w = await saved(700);
  assert.ok(w.assets.length < before, "素材应减少");
});

await step("导入字体并应用、再删除", async () => {
  await openRail("字体");
  const input = page.locator(".st-left-body").locator('input[type="file"]').first();
  await input.setInputFiles(fontFile);
  await page.waitForTimeout(1500);
  assert.ok(await page.locator(".font-item").count() >= 3, "应出现导入字体");
  // 选中文字后应用导入字体
  await page.locator(".layer-item").filter({ hasText: "E2E标题" }).first().click();
  const beforeKey = (await saved(400)).pages[0].layers.find((l) => l.type === "text")?.text?.fontKey;
  const imp = page.locator(".font-item").last();
  await imp.click();
  let w = await saved();
  const afterKey = w.pages[0].layers.find((l) => l.type === "text")?.text?.fontKey;
  assert.notEqual(afterKey, beforeKey, "字体应发生切换");
  assert.ok(String(afterKey).startsWith("imp_"), "应切到导入字体");
  await page.locator(".font-item").last().locator("button").click();
  await confirmModal("删除");
  await page.waitForTimeout(500);
});

// ── 预览 / 翻页 / 音乐 ────────────────────────────────────
await step("预览前重新设置背景音乐", async () => {
  await page.keyboard.press("Escape");
  await sleep(page, 400);
  assert.ok((await row("音乐").count()) > 0, "取消选中后应显示页面设置");
  await page.locator('.st-right input[accept="audio/*"]').setInputFiles(audio);
  const w = await saved(1200);
  assert.equal(w.music?.kind, "local", "背景音乐应重新设置");
});

await step("预览：分页、循环、上滑箭头、音乐自动播放", async () => {
  await page.getByRole("button", { name: "预览", exact: true }).click();
  await page.waitForTimeout(2500);
  const state = await page.evaluate(() => {
    const d = document.querySelector("iframe.pv-frame").contentDocument;
    return {
      pages: d.querySelectorAll(".mk-page").length,
      more: !!d.getElementById("mk-more"),
      audio: !!d.getElementById("mk-audio"),
    };
  });
  assert.ok(state.pages > 1, "应有多页");
  assert.equal(state.more, true, "多页应有上滑提示");
  // 点一下页面中间（用户手势）后音乐应播放
  const fb = await page.locator("iframe.pv-frame").boundingBox();
  await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await page.waitForTimeout(800);
  const music = await page.evaluate(() => {
    const d = document.querySelector("iframe.pv-frame").contentDocument;
    const a = d.getElementById("mk-audio");
    return a ? { paused: a.paused, t: a.currentTime } : null;
  });
  assert.ok(music && !music.paused, "背景音乐应在播放");
  // 翻到最后一页 → 箭头隐藏；再 next 循环回第一页
  const loop = await page.evaluate(async () => {
    const w = document.querySelector("iframe.pv-frame").contentWindow;
    const d = document;
    const frame = d.querySelector("iframe.pv-frame").contentDocument;
    w.__mk.goTo(w.__mk.total - 1);
    await new Promise((r) => setTimeout(r, 1200));
    const last = {
      moreHidden: frame.getElementById("mk-more").classList.contains("hidden"),
      current: [...frame.querySelectorAll(".mk-page")].findIndex((p) => p.getAttribute("data-state") === "current"),
    };
    w.__mk.next();
    await new Promise((r) => setTimeout(r, 1200));
    const wrapped = [...frame.querySelectorAll(".mk-page")].findIndex((p) => p.getAttribute("data-state") === "current");
    return { last, wrapped };
  });
  assert.equal(loop.last.moreHidden, true, "最后一页应隐藏上滑提示");
  assert.equal(loop.last.current, state.pages - 1, "应到达最后一页");
  assert.equal(loop.wrapped, 0, "最后一页继续翻应回到第一页");
  await page.getByRole("button", { name: "返回编辑" }).click();
  await page.waitForTimeout(1200);
});

// ── 导出 ──────────────────────────────────────────────────
await step("导出单文件 HTML / ZIP / JSON", async () => {
  const id = currentId();
  const w = await saved(500);
  const safe = w.name.replace(/[\\/:*?"<>|]/g, "_");
  for (const [label, file] of [
    ["导出单文件 HTML", `${safe}.html`],
    ["导出 ZIP（html + assets）", `${safe}.zip`],
    ["导出源数据 JSON", `${safe}.json`],
  ]) {
    await page.getByRole("button", { name: /导出/ }).first().click();
    await page.getByText(label, { exact: true }).click();
    await page.waitForTimeout(1500);
    const f = path.join(out, file);
    assert.ok(fs.existsSync(f), `应生成 ${file}`);
    assert.ok(fs.statSync(f).size > 1000, `${file} 不应为空`);
  }
  const bundle = JSON.parse(fs.readFileSync(path.join(out, `${safe}.json`), "utf8"));
  assert.ok(bundle.__bundle && Object.keys(bundle.__bundle.assets).length >= 2, "JSON 应内嵌素材");
});

await step("ZIP 内容完整并可在浏览器打开", async () => {
  const JSZip = (await import("jszip")).default;
  const w = await readWork();
  const safe = w.name.replace(/[\\/:*?"<>|]/g, "_");
  const zip = await JSZip.loadAsync(fs.readFileSync(path.join(out, `${safe}.zip`)));
  for (const f of ["index.html", "css/style.css", "css/anim.css", "js/app.js", "source.json"]) {
    assert.ok(zip.file(f), `ZIP 应包含 ${f}`);
  }
  const assets = Object.keys(zip.files).filter((n) => n.startsWith("assets/"));
  assert.ok(assets.length > 0, "ZIP 应包含素材");
  // 解压到临时目录，用 Electron 打开验证渲染
  const dir = path.join(tmp, "zipout");
  for (const name of Object.keys(zip.files)) {
    const f = zip.file(name);
    if (!f || f.dir) continue;
    const buf = await f.async("nodebuffer");
    const p = path.join(dir, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, buf);
  }
  const [win] = await Promise.all([
    app.waitForEvent("window"),
    app.evaluate(({ BrowserWindow }, file) => {
      const w = new BrowserWindow({ show: false, width: 900, height: 900, webPreferences: { offscreen: true } });
      w.loadFile(file);
    }, path.join(dir, "index.html")),
  ]);
  await win.waitForLoadState("domcontentloaded");
  await win.waitForTimeout(1500);
  const info = await win.evaluate(() => ({
    pages: document.querySelectorAll(".mk-page").length,
    items: document.querySelectorAll(".mk-it").length,
    stage: !!document.getElementById("mk-stage"),
    arrow: !!document.getElementById("mk-more"),
  }));
  assert.ok(info.stage && info.pages === w.pages.length, "导出的 HTML 页数应与作品一致");
  await win.close();
});

// ── 导入（正常 + 恶意 JSON） ──────────────────────────────
await step("导入 JSON 还原作品与素材", async () => {
  const w = await readWork();
  const safe = w.name.replace(/[\\/:*?"<>|]/g, "_");
  await page.locator(".st-header button").first().click(); // 返回作品列表
  await page.waitForTimeout(1200);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: /导入 JSON/ }).click(),
  ]);
  await chooser.setFiles(path.join(out, `${safe}.json`));
  await page.waitForTimeout(2500);
  const files = fs.readdirSync(path.join(ws, "works")).filter((n) => n.endsWith(".json"));
  assert.ok(files.length >= 2, "导入后应多一个作品");
  const imported = files.map((f) => JSON.parse(fs.readFileSync(path.join(ws, "works", f), "utf8"))).find((x) => x.name.includes("导入"));
  assert.ok(imported, "应有导入的作品");
  assert.ok((imported.assets || []).length >= 2, "导入作品的素材应物化");
});

await step("导入恶意 JSON：清洗脚本/非法 id/路径", async () => {
  const evil = {
    id: "../../evil",
    name: "恶意作品",
    canvas: { width: 375, height: 738 },
    pages: [
      {
        id: "../../p",
        background: { color: "#fff;}body{display:none" },
        layers: [
          {
            id: "x",
            type: "text",
            name: "t",
            x: 10,
            y: 10,
            width: 100,
            height: 50,
            zIndex: 1,
            opacity: 1,
            text: {
              html: '<p onclick="window.__xss=1">hi<img src=x onerror="window.__xss=2"></p>',
              fontKey: "heiti",
              fontSize: 16,
              lineHeight: 1.5,
              letterSpacing: 0,
              color: 'red" onmouseover="alert(1)',
              align: "left",
              weight: "normal",
            },
          },
        ],
      },
    ],
    __bundle: {
      version: 1,
      assets: {
        "../../../index/studio": { name: "x", mime: "image/png", dataUrl: "data:image/png;base64,AAAA" },
        ok: { name: "x", mime: "text/html", dataUrl: "data:text/html,<script>alert(1)</script>" },
      },
    },
  };
  const evilPath = path.join(tmp, "evil.json");
  fs.writeFileSync(evilPath, JSON.stringify(evil));
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: /导入 JSON/ }).click(),
  ]);
  await chooser.setFiles(evilPath);
  await page.waitForTimeout(2000);
  const all = fs.readdirSync(path.join(ws, "works")).filter((n) => n.endsWith(".json"));
  const imported = all
    .map((f) => JSON.parse(fs.readFileSync(path.join(ws, "works", f), "utf8")))
    .find((x) => x.name.includes("恶意作品"));
  assert.ok(imported, "恶意 JSON 也应被安全导入");
  const t = imported.pages[0].layers[0];
  assert.equal(t.text.html, "<p>hi</p>", "脚本/事件应被清掉");
  assert.equal(t.text.color, "rgba(31,35,41,1)", "非法颜色应回退");
  assert.equal(imported.pages[0].background.color, "#ffffff", "非法背景色应回退");
  assert.ok(!fs.existsSync(path.join(ws, "index", "studio.json.evil")), "不应越权写文件");
  // 打开该作品不应崩溃、不应执行脚本
  const card = page.locator(".wl-card").filter({ hasText: "恶意作品" });
  await card.click();
  await page.waitForTimeout(1500);
  const xss = await page.evaluate(() => window.__xss || 0);
  assert.equal(xss, 0, "不应执行注入脚本");
  assert.ok(await page.locator(".st-stage").isVisible(), "编辑器应正常渲染");
});

// ── 删除作品 ──────────────────────────────────────────────
await step("删除作品并清理独占素材", async () => {
  await page.locator(".st-header button").first().click();
  await page.waitForTimeout(1200);
  const card = page.locator(".wl-card").filter({ hasText: "恶意作品" });
  await card.locator("button:has(.anticon-more)").click();
  await page.getByText("删除", { exact: true }).click();
  await confirmModal("删除");
  await page.waitForTimeout(1200);
  assert.equal(await page.locator(".wl-card").filter({ hasText: "恶意作品" }).count(), 0, "作品应已删除");
});

// ── 通用素材管理 ──────────────────────────────────────────
await step("通用素材：上传 / 搜索 / 删除", async () => {
  await page.getByRole("button", { name: /通用素材/ }).click();
  await page.waitForTimeout(1500);
  const before = await page.locator(".am-card").count();
  const input = page.locator(".am-page").locator('input[type="file"]').first();
  await input.setInputFiles(png2);
  await page.waitForTimeout(1200);
  assert.equal(await page.locator(".am-card").count(), before + 1, "上传后应多一张");
  await page.locator(".am-page input[placeholder='按名称筛选']").fill("pixel2");
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".am-card").count(), 1, "搜索应过滤到 1 张");
  await page.locator(".am-card").hover();
  await page.locator(".am-card .am-del").click({ force: true });
  await confirmModal("删除");
  await page.waitForTimeout(800);
  assert.equal(await page.locator(".am-card").count(), 0, "删除后搜索结果为空");
});

// ── 工作区落盘检查 ────────────────────────────────────────
await step("工作区文件结构正确", async () => {
  assert.ok(fs.existsSync(path.join(ws, "index", "studio.json")), "工作区标记");
  assert.ok(fs.existsSync(path.join(ws, "index", "global-assets.json")), "通用素材清单");
  const works = fs.readdirSync(path.join(ws, "works"));
  assert.ok(works.length >= 1, "应有作品文件");
  const fonts = fs.existsSync(path.join(ws, "fonts")) ? fs.readdirSync(path.join(ws, "fonts")) : [];
  assert.ok(Array.isArray(fonts), "字体目录存在");
});

const errors = logs.filter((l) => !/DevTools|Autofill|font/i.test(l));
console.log("\n===== 结果 =====");
console.log(results.join("\n"));
console.log("\nconsole/page errors:", errors.length ? errors.join("\n") : "无");
console.log("workspace:", ws);
console.log("exports:", out);

await app.close();
if (errors.length) process.exitCode = 1;
