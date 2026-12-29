import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { buildNfo } from "../src/export.js";
import {
  buildOrganizationPlan,
  buildTokenContext,
  choosePreferredCode,
  displayCodeAliases,
  renderNameTemplate,
  sanitizePathComponent,
} from "../src/organize.js";

const sampleWork = {
  source: "gvwiki",
  externalId: "old-19",
  code: "PDR19",
  codes: ["PDR19", "KPAN019"],
  title: "赤い糸",
  originalTitle: "赤い糸",
  releaseDate: "2015-09-19",
  runtime: 120,
  studio: "KO-VIDEO",
  label: "PANDORA",
  series: "PANDORA",
  rating: 4.5,
  coverUrl: "https://www.gvwiki.com/media/a.jpg",
  actors: [{ name: "甲" }, { name: "乙" }],
  tags: ["剧情"],
  raw: { codes: ["PDR19", "KPAN019"] },
};

test("选择新番号：PDR 旧番号优先使用 KPAN 新番号，旧番号仍可作 {sourcecode}", () => {
  assert.equal(choosePreferredCode(sampleWork), "KPAN019");
  assert.equal(choosePreferredCode({ code: "KERO140", codes: ["KERO140", "ERS139"] }), "KERO140");
  assert.equal(choosePreferredCode({ code: "HNK-190" }), "HNK-190");
  const ctx = buildTokenContext(sampleWork);
  assert.equal(ctx.code, "KPAN019 + PDR19");
  assert.equal(ctx.codes, "KPAN019 + PDR19");
  assert.equal(ctx.newcode, "KPAN019");
  assert.equal(ctx.sourcecode, "PDR19");
  assert.equal(ctx.actors, "甲、乙");
  assert.equal(ctx.actor, "甲");
  assert.equal(ctx.year, "2015");
  assert.equal(ctx.runtime, "120");
  assert.equal(ctx.rating, "4.5");
});

test("模板渲染：自定义字符原样保留，变量替换正确，未知变量不破坏", () => {
  const rendered = renderNameTemplate("[KO-精选] {newcode} - {title} ({year}) [{actors}] {unknown}", sampleWork);
  assert.equal(rendered, "[KO-精选] KPAN019 - 赤い糸 (2015) [甲、乙] {unknown}");
});

test("重命名最大字符数自定义：限制文件名主体长度，扩展名保留", () => {
  const base = path.resolve("library");
  const row = { path: path.join(base, "source.mp4"), filename: "source.mp4", ext: ".mp4" };
  const work = { code: "ABC-001", title: "あ".repeat(80), actors: [] };
  const plan = buildOrganizationPlan({
    row,
    work,
    settings: { renameEnabled: true, renameTemplate: "{title}", renameMaxLength: 30 },
  });
  assert.equal(plan.targetFilename.endsWith(".mp4"), true);
  assert.equal([...plan.targetFilename.slice(0, -4)].length, 30);
  const longer = buildOrganizationPlan({
    row,
    work,
    settings: { renameEnabled: true, renameTemplate: "{title}", renameMaxLength: 200 },
  });
  assert.equal([...longer.targetFilename.slice(0, -4)].length, 80);
});

test("重命名标题可去除【...Full HD】等宣传标签，可关闭保留", () => {
  const base = path.resolve("library");
  const row = { path: path.join(base, "source.mp4"), filename: "source.mp4", ext: ".mp4" };
  const work = {
    code: "KPP-0113",
    raw: { codes: ["KPP-0113"] },
    title: "【カピバラワークス：Full HD】【YU-TA is BACK】3本の肉棒で乱れ狂咲!",
    actors: [],
  };
  const ctx = buildTokenContext(work);
  assert.equal(ctx.title, "【YU-TA is BACK】3本の肉棒で乱れ狂咲!");
  assert.equal(ctx.originalTitle, "【カピバラワークス：Full HD】【YU-TA is BACK】3本の肉棒で乱れ狂咲!");
  const cleaned = buildOrganizationPlan({
    row,
    work,
    settings: { renameEnabled: true, renameTemplate: "{title}", stripTitlePromotions: true },
  });
  assert.equal(cleaned.targetFilename, "【YU-TA is BACK】3本の肉棒で乱れ狂咲!.mp4");
  const kept = buildOrganizationPlan({
    row,
    work,
    settings: { renameEnabled: true, renameTemplate: "{title}", stripTitlePromotions: false },
  });
  assert.equal(kept.targetFilename, "【カピバラワークス：Full HD】【YU-TA is BACK】3本の肉棒で乱れ狂咲!.mp4");
  assert.ok(buildNfo(work).includes("【カピバラワークス：Full HD】"), "NFO 标题应保持原始元数据");
});

test("重命名/文件夹番号统一整合：KPP 与 CAPY 按 raw.codes 交叉番号展示，不再生成同号假别名", () => {
  const work = { code: "KPP-1006", raw: { codes: ["KPP-1006", "CAPY-1005"] }, title: "标题", actors: [] };
  assert.deepEqual(displayCodeAliases(work), ["KPP-1006", "CAPY-1005"]);
  const ctx = buildTokenContext(work);
  assert.equal(ctx.code, "KPP-1006 + CAPY-1005");
  assert.equal(ctx.codes, "KPP-1006 + CAPY-1005");
  assert.equal(ctx.newcode, "KPP-1006");
  assert.equal(ctx.sourcecode, "KPP-1006");
  assert.equal(renderNameTemplate("{code} - {title}", work), "KPP-1006 + CAPY-1005 - 标题");
  const fromCapy = { code: "CAPY-1005", raw: { codes: ["CAPY-1005", "KPP-1006"] }, title: "标题", actors: [] };
  assert.deepEqual(displayCodeAliases(fromCapy), ["KPP-1006", "CAPY-1005"]);
  assert.equal(buildTokenContext(fromCapy).newcode, "KPP-1006");
});

test("ACCEED 多番号作品按 raw.codes 展示：ACST/ACD/ACSM 不按同号硬合并", () => {
  const work = { code: "ACST044", raw: { codes: ["ACST044", "ACD-028"] }, title: "IKUZE", actors: [] };
  assert.deepEqual(displayCodeAliases(work), ["ACST044", "ACD-028"]);
  assert.equal(renderNameTemplate("{code} - {title}", work), "ACST044 + ACD-028 - IKUZE");
  const multi = { code: "ACSM278", raw: { codes: ["ACSM278", "ACSM276", "ACD276"] }, title: "少年チンポ虐め", actors: [] };
  assert.deepEqual(displayCodeAliases(multi), ["ACSM278", "ACSM276", "ACD276"]);
  // ACD272 与 ACSM272 属于不同编号体系，不能自动视为同一作品。
  assert.equal(
    buildTokenContext({ code: "ACD272", raw: { codes: ["ACD272"] }, title: "作品", actors: [] }).code,
    "ACD272",
  );
});

test("路径片段清理：保留中文/括号/自定义字符，清理 Windows 非法字符与保留名", () => {
  assert.equal(sanitizePathComponent('A/B:C*?"<>|D'), "A B C D");
  assert.equal(sanitizePathComponent("  [限定] 作品：1  "), "[限定] 作品：1");
  assert.equal(sanitizePathComponent("CON"), "_CON");
  assert.equal(sanitizePathComponent("作品... "), "作品");
  assert.equal(sanitizePathComponent("", { fallback: "未命名" }), "未命名");
  assert.ok([...sanitizePathComponent("あ".repeat(200), { maxLength: 50 })].length === 50);
  const japanese = sanitizePathComponent("あ".repeat(100), { maxLength: 100 });
  assert.equal(Buffer.byteLength(japanese, "utf8"), 240);
});

test("整理计划：重命名、移动、独立文件夹与幂等计算", () => {
  const base = path.resolve("library");
  const row = { path: path.join(base, "old-source.mp4"), filename: "old-source.mp4", ext: ".mp4" };
  const rename = buildOrganizationPlan({
    row, work: sampleWork,
    settings: { renameEnabled: true, renameTemplate: "{newcode} - {title} [{actors}]" },
  });
  assert.equal(rename.targetDir, base);
  assert.equal(rename.targetFilename, "KPAN019 - 赤い糸 [甲、乙].mp4");
  assert.equal(rename.videoChanged, true);

  const folderInPlace = buildOrganizationPlan({
    row, work: sampleWork,
    settings: { folderPerWork: true, folderTemplate: "[{code}] {title}", renameEnabled: true, renameTemplate: "{code}" },
  });
  assert.equal(folderInPlace.targetDir, path.join(base, "[KPAN019 + PDR19] 赤い糸"));
  assert.equal(folderInPlace.targetFilename, "KPAN019 + PDR19.mp4");

  const alreadyInside = buildOrganizationPlan({
    row: { ...row, path: path.join(base, "[KPAN019 + PDR19] 赤い糸", "KPAN019 + PDR19.mp4"), filename: "KPAN019 + PDR19.mp4" },
    work: sampleWork,
    settings: { folderPerWork: true, folderTemplate: "[{code}] {title}", renameEnabled: true, renameTemplate: "{code}" },
  });
  assert.equal(alreadyInside.targetDir, path.join(base, "[KPAN019 + PDR19] 赤い糸"));
  assert.equal(alreadyInside.videoChanged, false);

  const moveDir = path.join(base, "organized");
  const move = buildOrganizationPlan({
    row, work: sampleWork,
    settings: { moveEnabled: true, moveToDir: moveDir, folderPerWork: true, folderTemplate: "{code} {title}", renameEnabled: true, renameTemplate: "{newcode} - {title}" },
  });
  assert.equal(move.baseDir, moveDir);
  assert.equal(move.targetDir, path.join(moveDir, "KPAN019 + PDR19 赤い糸"));
  assert.equal(move.targetFilename, "KPAN019 - 赤い糸.mp4");

  assert.throws(() => buildOrganizationPlan({ row, work: sampleWork, settings: { moveEnabled: true, moveToDir: "" } }), /未配置移动目标目录/);
});

test("NFO 优先使用新番号（PDR19 + KPAN019 → num KPAN019）", () => {
  const nfo = buildNfo(sampleWork);
  assert.ok(nfo.includes("  <num>KPAN019</num>"));
  assert.ok(nfo.includes("<sorttitle>KPAN019 赤い糸</sorttitle>"));
});

test("应用时使用设置中的 renameMaxLength 限制文件名主体长度", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-rename-maxlength-"));
  const mediaDir = path.join(tmp, "source");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const { file } = await scanSingle(app, mediaDir, "old-source.mp4");
    const workId = app.service.store.upsertWork(
      { ...sampleWork, code: "LONG-001", title: "あ".repeat(90), raw: { codes: [] } },
      "测试来源",
    );
    app.service.store.db.prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.99 WHERE id = ?").run(workId, file.id);
    app.service.updateSettings({
      renameEnabled: true,
      renameTemplate: "{title}",
      renameMaxLength: 30,
      moveEnabled: false,
      folderPerWork: false,
      folderGroupBy: "none",
      downloadPoster: false,
      downloadFanart: false,
    });
    const applied = await app.service.applyFile(file.id, {});
    const basename = path.basename(applied.file.path);
    assert.equal(basename.endsWith(".mp4"), true);
    assert.equal([...basename.slice(0, -4)].length, 30);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

async function scanSingle(app, mediaDir, filename) {
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, filename), "demo-video-bytes");
  const root = await app.service.addRoot(mediaDir);
  const job = app.service.startScan(root.id);
  for (;;) {
    const j = app.service.getJob(job.id);
    if (["done", "failed"].includes(j.status)) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  const file = app.service.listFiles({}).files[0];
  const workId = app.service.store.upsertWork(sampleWork, "GV WiKi");
  app.service.store.db.prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.96 WHERE id = ?").run(workId, file.id);
  app.service.http.buffer = async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: "image/jpeg" });
  return { root, file };
}

test("应用时重命名 + 移动 + 独立文件夹：影片/NFO/海报一起进入新目录，自动添加目标根目录", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-organize-"));
  const mediaDir = path.join(tmp, "source");
  const organizedDir = path.join(tmp, "organized-library");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const { file } = await scanSingle(app, mediaDir, "old-source.mp4");
    // 预先放一个同名但不同内容的文件，验证不会覆盖而是追加 (2)。
    const folderDir = path.join(organizedDir, "KPAN019 + PDR19 赤い糸");
    await fsp.mkdir(folderDir, { recursive: true });
    const conflictPath = path.join(folderDir, "[KO] KPAN019 - 赤い糸 [甲、乙].mp4");
    await fsp.writeFile(conflictPath, "existing-other-file");

    assert.throws(() => app.service.updateSettings({ moveEnabled: true, moveToDir: "" }), /移动目标目录/);
    app.service.updateSettings({
      renameEnabled: true,
      renameTemplate: "[KO] {newcode} - {title} [{actors}]",
      moveEnabled: true,
      moveToDir: organizedDir,
      folderPerWork: true,
      folderTemplate: "{code} {title}",
    });
    const applied = await app.service.applyFile(file.id, {});
    assert.equal(applied.ok, true);
    assert.equal(applied.organization.moved, true);
    assert.equal(applied.organization.renamed, true);
    assert.equal(applied.organization.folderName, "KPAN019 + PDR19 赤い糸");
    const expectedVideo = path.join(folderDir, "[KO] KPAN019 - 赤い糸 [甲、乙] (2).mp4");
    assert.equal(applied.file.path, expectedVideo);
    assert.equal(applied.file.status, "applied");
    assert.equal(fs.readFileSync(conflictPath, "utf8"), "existing-other-file", "已存在的同名文件不应被覆盖");
    assert.equal(fs.existsSync(path.join(mediaDir, "old-source.mp4")), false, "原影片应已移动");
    const base = expectedVideo.slice(0, -4);
    assert.ok(fs.existsSync(`${base}.nfo`));
    assert.ok(fs.existsSync(`${base}-poster.jpg`));
    assert.equal(applied.file.nfoWritten, true);
    assert.equal(applied.file.posterWritten, true);
    assert.equal(applied.file.localPosterUrl, `/api/poster/${file.id}`);
    const nfo = fs.readFileSync(`${base}.nfo`, "utf8");
    assert.ok(nfo.includes("<num>KPAN019</num>"));
    assert.ok(nfo.includes("<name>甲</name>"));
    const roots = app.service.listRoots();
    assert.ok(roots.some((r) => r.path === organizedDir), "目标目录应自动加入媒体目录索引");
    const dbRow = app.service.getFileRow(file.id);
    assert.equal(dbRow.path, expectedVideo);
    assert.equal(dbRow.dir, folderDir);
    assert.equal(dbRow.filename, path.basename(expectedVideo));

    // 再次应用保持幂等：不产生 (2) (2)，并备份已有 NFO/海报。
    const again = await app.service.applyFile(file.id, {});
    assert.equal(again.file.path, expectedVideo);
    assert.equal(again.organization.videoChanged, false);
    assert.ok(again.backupDir && fs.existsSync(again.backupDir));
    assert.equal(fs.readdirSync(folderDir).some((name) => name.includes("(2) (2)")), false);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("不移动文件时也可原地建立独立作品文件夹", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-organize-inplace-"));
  const mediaDir = path.join(tmp, "source");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const { file } = await scanSingle(app, mediaDir, "[PDR19] 赤い糸.mp4");
    app.service.updateSettings({
      renameEnabled: true,
      renameTemplate: "{newcode} - {title}",
      moveEnabled: false,
      moveToDir: "",
      folderPerWork: true,
      folderTemplate: "[{code}] {title}",
    });
    const applied = await app.service.applyFile(file.id, {});
    const targetDir = path.join(mediaDir, "[KPAN019 + PDR19] 赤い糸");
    const targetVideo = path.join(targetDir, "KPAN019 - 赤い糸.mp4");
    assert.equal(applied.file.path, targetVideo);
    assert.equal(applied.organization.moved, true);
    assert.equal(applied.organization.renamed, true);
    assert.ok(fs.existsSync(targetVideo));
    assert.ok(fs.existsSync(path.join(targetDir, "KPAN019 - 赤い糸.nfo")));
    assert.ok(fs.existsSync(path.join(targetDir, "KPAN019 - 赤い糸-poster.jpg")));
    assert.equal(fs.existsSync(path.join(mediaDir, "[PDR19] 赤い糸.mp4")), false);
    assert.equal(app.service.listRoots().length, 1, "未启用移动时不应新增根目录");
    assert.equal(app.service.getFileRow(file.id).path, targetVideo);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("按作品系列分组：美尻犯不同来源与标题写法归入同一文件夹", () => {
  const base = path.resolve("library");
  const row = { path: path.join(base, "美尻犯IX.mp4"), filename: "美尻犯IX.mp4", ext: ".mp4" };
  const works = [
    { ...sampleWork, source: "kocompany", code: "KSF203", title: "美尻犯XXIII", series: "美尻犯", label: "Secret Film", studio: "KO" },
    {
      ...sampleWork,
      source: "ko_shop",
      code: "KSF147_DVD",
      title: "美尻犯 XIV",
      series: "Secret Film",
      label: "Secret Film",
      studio: "KOカンパニー",
    },
    {
      ...sampleWork,
      source: "kotube",
      code: "",
      title: "【Secret Film】 美尻犯IX -淫肛密戯-",
      series: "",
      label: "Secret Film",
      studio: "KO COMPANY",
    },
    { ...sampleWork, source: "gvwiki", code: "", title: "美尻犯II", series: "-", label: "", studio: "KO-VIDEO" },
  ];
  for (const work of works) {
    const plan = buildOrganizationPlan({
      row,
      work,
      settings: { folderGroupBy: "series", folderPerWork: false, moveEnabled: false, renameEnabled: false },
    });
    assert.equal(plan.groupName, "美尻犯");
    assert.equal(plan.targetDir, path.join(base, "美尻犯"));
  }
});

test("厂牌分组下再按系列建立二级文件夹", () => {
  const base = path.resolve("library");
  const organized = path.join(base, "organized");
  const row = { path: path.join(base, "美尻犯XIV.mp4"), filename: "美尻犯XIV.mp4", ext: ".mp4" };
  const works = [
    {
      ...sampleWork,
      source: "kocompany",
      code: "KSF214",
      title: "裏美尻犯",
      series: "美尻犯",
      label: "Secret Film",
      studio: "KO",
    },
    {
      ...sampleWork,
      source: "ko_shop",
      code: "KSF147_DVD",
      title: "美尻犯 XIV",
      series: "Secret Film",
      label: "Secret Film",
      studio: "KOカンパニー",
    },
    {
      ...sampleWork,
      source: "gvwiki",
      code: "",
      title: "【Secret Film】 美尻犯XIII -淫肛密戯-",
      series: "-",
      label: "Secret Film",
      studio: "KO VIDEO",
    },
  ];
  for (const work of works) {
    const plan = buildOrganizationPlan({
      row,
      work,
      settings: {
        folderGroupBy: "label",
        folderSeriesSubfolder: true,
        folderPerWork: false,
        moveEnabled: true,
        moveToDir: organized,
        renameEnabled: false,
      },
    });
    assert.deepEqual(plan.groupPath, ["SECRET FILM", "美尻犯"]);
    assert.equal(plan.targetDir, path.join(organized, "SECRET FILM", "美尻犯"));
  }
  const perWork = buildOrganizationPlan({
    row,
    work: { ...works[0], code: "KSF214", codes: [], raw: { codes: ["KSF214"] } },
    settings: {
      folderGroupBy: "label",
      folderSeriesSubfolder: true,
      folderPerWork: true,
      folderTemplate: "{code} {title}",
      moveEnabled: true,
      moveToDir: organized,
      renameEnabled: false,
    },
  });
  assert.equal(
    perWork.targetDir,
    path.join(organized, "SECRET FILM", "美尻犯", "KSF214 + SF214 裏美尻犯"),
  );
});

test("厂牌缺失或挂在副厂牌的同系列作品，仍归入系列主厂牌目录", () => {
  const base = path.resolve("library");
  const organized = path.join(base, "organized");
  const row = { path: path.join(base, "美尻犯X.mp4"), filename: "美尻犯X.mp4", ext: ".mp4" };
  const settings = {
    folderGroupBy: "label",
    folderSeriesSubfolder: true,
    folderPerWork: false,
    moveEnabled: true,
    moveToDir: organized,
    renameEnabled: false,
    knownGroupLabels: ["Secret Film", "S. STAR", "KO-VIDEO", "KOカンパニー", "KO COMPANY"],
    seriesLabelMap: { 美尻犯: "Secret Film" },
    seriesCounts: { 美尻犯: 30 },
  };
  const works = [
    // GV Wi Ki：label 为空，series 正常。
    { source: "gvwiki", title: "美尻犯X", series: "美尻犯", label: "", studio: "KO-VIDEO" },
    // GVDB：series 是占位符。
    { source: "gvdb", title: "美尻犯 XI", series: "-", label: "", studio: "KO-VIDEO" },
    // KO-SHOP：series 填的是厂牌，label 为空。
    { source: "ko_shop", title: "美尻犯 XIV", series: "Secret Film", label: "", studio: "KOカンパニー" },
    // KO TUBE：副厂牌 S. STAR 的 ANOTHER 篇。
    {
      source: "kotube",
      title: "【SUPER STAR】 ANOTHER 美尻犯 -廣木ヒロキ-",
      series: "",
      label: "S. STAR",
      studio: "KO COMPANY",
    },
    // KO TUBE：标题里只有厂牌标签与作品名。
    { source: "kotube", title: "【Secret Film】 美尻犯II -淫肛密戯-", series: "", label: "Secret Film", studio: "KO COMPANY" },
  ];
  for (const work of works) {
    const plan = buildOrganizationPlan({ row, work: { ...sampleWork, ...work }, settings });
    assert.deepEqual(plan.groupPath, ["SECRET FILM", "美尻犯"], `work=${work.title}`);
    assert.equal(plan.targetDir, path.join(organized, "SECRET FILM", "美尻犯"), `work=${work.title}`);
  }
});

test("系列子文件夹：单部独有推断名与同名系列都不额外建目录", () => {
  const base = path.resolve("library");
  const organized = path.join(base, "organized");
  const row = { path: path.join(base, "x.mp4"), filename: "x.mp4", ext: ".mp4" };
  const baseSettings = {
    folderGroupBy: "label",
    folderSeriesSubfolder: true,
    folderPerWork: false,
    moveEnabled: true,
    moveToDir: organized,
    renameEnabled: false,
    knownGroupLabels: ["Secret Film", "BACK SNIPER"],
    seriesLabelMap: {},
  };

  // 全库只有这一部作品用到的推断系列名：不单独成夹。
  const single = buildOrganizationPlan({
    row,
    work: { ...sampleWork, title: "美尻犯X", series: "美尻犯", label: "Secret Film", studio: "KO" },
    settings: { ...baseSettings, seriesCounts: { 美尻犯: 1 } },
  });
  assert.deepEqual(single.groupPath, ["SECRET FILM"]);
  assert.equal(single.targetDir, path.join(organized, "SECRET FILM"));

  // 系列名与上一级厂牌同名：不重复建一层同名目录。
  const same = buildOrganizationPlan({
    row,
    work: { ...sampleWork, title: "BACK SNIPER 12", series: "BACK SNIPER", label: "BACK SNIPER", studio: "BACK SNIPER" },
    settings: { ...baseSettings, seriesCounts: { backsniper: 3 } },
  });
  assert.deepEqual(same.groupPath, ["BACK SNIPER"]);
  assert.equal(same.targetDir, path.join(organized, "BACK SNIPER"));
});
