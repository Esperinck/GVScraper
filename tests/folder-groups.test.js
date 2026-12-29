import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { buildOrganizationPlan, resolveFolderGroupName } from "../src/organize.js";

const work = {
  code: "BR-099",
  title: "恋するケツマン男子",
  studio: "BRAVO WORKS",
  label: "BRAVO!",
  coverUrl: "https://www.bravo-japan.com/cover.jpg",
  actors: [],
};

test("上级分组名：厂牌优先回退制作商、制作商、番号系列（新番号前缀）", () => {
  assert.equal(resolveFolderGroupName(work, "label"), "BRAVO!");
  assert.equal(resolveFolderGroupName({ ...work, label: "" }, "label"), "BRAVO!");
  assert.equal(resolveFolderGroupName({ ...work, label: "-", studio: "KO-VIDEO" }, "label"), "KO VIDEO");
  assert.equal(resolveFolderGroupName({ ...work, label: "", studio: "" }, "label"), "未分类厂牌");
  assert.equal(resolveFolderGroupName({ code: "ACSM271", label: "", studio: "" }, "label"), "ACCEED");
  assert.equal(resolveFolderGroupName({ code: "ACSM271", label: "", studio: "", source: "acceed_official" }, "studio"), "ACCEED");
  assert.equal(resolveFolderGroupName(work, "studio"), "BRAVO!");
  assert.equal(resolveFolderGroupName({ ...work, studio: "" }, "studio"), "未分类制作商");
  assert.equal(resolveFolderGroupName({ code: "PDR19", codes: ["PDR19", "KPAN019"] }, "codeSeries"), "KPAN");
  assert.equal(resolveFolderGroupName({ code: "BR-099" }, "codeSeries"), "BR");
  assert.equal(resolveFolderGroupName({ code: "JUSTICE5TH18" }, "codeSeries"), "JUSTICE");
  assert.equal(resolveFolderGroupName({ code: "" }, "codeSeries"), "未分类系列");
  assert.equal(resolveFolderGroupName({ label: "A/B:C" }, "label"), "A B C");
  assert.equal(resolveFolderGroupName(work, "none"), "");
});

test("厂牌别名归一：Capybara / KO / Men's Rush 等不同写法合并到同一分组", () => {
  for (const studio of ["Capy カピバラワークス", "Capybara カピバラワークス", "カピバラワークス", "Capybara Works"]) {
    assert.equal(resolveFolderGroupName({ label: "", studio }, "label"), "Capybara カピバラワークス");
  }
  for (const studio of ["KO", "KO-VIDEO", "KO VIDEO", "KO COMPANY", "KO TUBE"]) {
    assert.equal(resolveFolderGroupName({ label: "", studio }, "label"), "KO VIDEO");
  }
  assert.equal(resolveFolderGroupName({ label: "", studio: "BRAVO-WORKS" }, "label"), "BRAVO!");
  assert.equal(resolveFolderGroupName({ label: "", studio: "BRAVO WORKS" }, "studio"), "BRAVO!");
  assert.equal(resolveFolderGroupName({ label: "", studio: "Men’s Rush.tv" }, "label"), "Men's Rush.tv");
  assert.equal(resolveFolderGroupName({ label: "", studio: "Men's Rush.tv" }, "studio"), "Men's Rush.tv");
  assert.equal(resolveFolderGroupName({ label: "KO EAST", studio: "KO EAST" }, "label"), "KO EAST");
  assert.equal(resolveFolderGroupName({ label: "", studio: "" }, "label"), "未分类厂牌");
});

test("整理计划增加一级：目标 = 基准目录/分组/作品文件夹", () => {
  const base = path.resolve("library");
  const row = { path: path.join(base, "old.mp4"), filename: "old.mp4", ext: ".mp4" };
  const settings = {
    folderPerWork: true,
    folderTemplate: "{code} {title}",
    renameEnabled: true,
    renameTemplate: "{code} - {title}",
  };
  const labelPlan = buildOrganizationPlan({ row, work, settings: { ...settings, folderGroupBy: "label" } });
  assert.equal(labelPlan.groupName, "BRAVO!");
  assert.equal(labelPlan.targetDir, path.join(base, "BRAVO!", "BR-099 + BRV-099 恋するケツマン男子"));
  assert.equal(labelPlan.targetFilename, "BR-099 + BRV-099 - 恋するケツマン男子.mp4");

  const studioPlan = buildOrganizationPlan({ row, work: { ...work, label: "" }, settings: { ...settings, folderGroupBy: "label" } });
  assert.equal(studioPlan.targetDir, path.join(base, "BRAVO!", "BR-099 + BRV-099 恋するケツマン男子"));

  const seriesPlan = buildOrganizationPlan({ row, work: { ...work, code: "PDR19", codes: ["PDR19", "KPAN019"] }, settings: { ...settings, folderGroupBy: "codeSeries" } });
  assert.equal(seriesPlan.groupName, "KPAN");
  assert.equal(seriesPlan.targetDir, path.join(base, "KPAN", "KPAN019 + PDR19 恋するケツマン男子"));

  // 移动模式：基准目录换成 moveToDir，仍保留厂牌分组。
  const moveDir = path.join(base, "organized");
  const movePlan = buildOrganizationPlan({
    row, work,
    settings: { ...settings, folderGroupBy: "label", moveEnabled: true, moveToDir: moveDir },
  });
  assert.equal(movePlan.targetDir, path.join(moveDir, "BRAVO!", "BR-099 + BRV-099 恋するケツマン男子"));

  // 已在同一分组/作品文件夹内保持原地，不重复嵌套。
  const organizedDir = path.join(base, "BRAVO!", "BR-099 + BRV-099 恋するケツマン男子");
  const insideRow = { path: path.join(organizedDir, "BR-099 + BRV-099.mp4"), filename: "BR-099 + BRV-099.mp4", ext: ".mp4" };
  const insidePlan = buildOrganizationPlan({
    row: insideRow, work,
    settings: { ...settings, folderGroupBy: "label", renameEnabled: true, renameTemplate: "{code}" },
  });
  assert.equal(insidePlan.targetDir, organizedDir);
  assert.equal(insidePlan.videoChanged, false);

  // 旧结构（作品文件夹直接在根目录）启用分组后会移动到新的分组目录。
  const oldOrganizedRow = { path: path.join(base, "BR-099 + BRV-099 恋するケツマン男子", "BR-099 + BRV-099.mp4"), filename: "BR-099 + BRV-099.mp4", ext: ".mp4" };
  const oldPlan = buildOrganizationPlan({
    row: oldOrganizedRow, work,
    settings: { ...settings, folderGroupBy: "label", renameEnabled: true, renameTemplate: "{code}" },
  });
  assert.equal(oldPlan.targetDir, organizedDir);
});

test("未启用独立作品文件夹时，仍可按厂牌/番号系列创建分组文件夹", () => {
  const base = path.resolve("library");
  const row = { path: path.join(base, "old.mp4"), filename: "old.mp4", ext: ".mp4" };
  const plan = buildOrganizationPlan({
    row,
    work,
    settings: { folderGroupBy: "label", folderPerWork: false, renameEnabled: false },
  });
  assert.equal(plan.folderName, null);
  assert.equal(plan.groupName, "BRAVO!");
  assert.equal(plan.targetDir, path.join(base, "BRAVO!"));
  assert.equal(plan.targetFilename, "old.mp4");
  assert.equal(plan.videoChanged, true);
  assert.equal(plan.moveRequested, true);

  const inside = buildOrganizationPlan({
    row: { path: path.join(base, "BRAVO!", "old.mp4"), filename: "old.mp4", ext: ".mp4" },
    work,
    settings: { folderGroupBy: "label", folderPerWork: false, renameEnabled: false },
  });
  assert.equal(inside.targetDir, path.join(base, "BRAVO!"));
  assert.equal(inside.videoChanged, false);

  const aliasWork = { ...work, label: "", studio: "BRAVO-WORKS" };
  const oldAlias = buildOrganizationPlan({
    row: { path: path.join(base, "BRAVO-WORKS", "old.mp4"), filename: "old.mp4", ext: ".mp4" },
    work: aliasWork,
    settings: { folderGroupBy: "label", folderPerWork: false, renameEnabled: false },
  });
  assert.equal(oldAlias.groupName, "BRAVO!");
  assert.equal(oldAlias.targetDir, path.join(base, "BRAVO!"));
  assert.equal(oldAlias.videoChanged, true);

  const series = buildOrganizationPlan({
    row,
    work,
    settings: { folderGroupBy: "codeSeries", folderPerWork: false, renameEnabled: false, moveEnabled: true, moveToDir: path.join(base, "organized") },
  });
  assert.equal(series.groupName, "BR");
  assert.equal(series.targetDir, path.join(base, "organized", "BR"));
  assert.equal(series.targetFilename, "old.mp4");
});

test("设置校验：分组方式必须合法，且可不依赖独立作品文件夹", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-group-settings-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const groupedOnly = app.service.updateSettings({ folderGroupBy: "label" });
    assert.equal(groupedOnly.settings.folderGroupBy, "label");
    assert.equal(groupedOnly.settings.folderPerWork, false);
    assert.throws(() => app.service.updateSettings({ folderPerWork: true, folderGroupBy: "bad" }), /上级分组方式/);
    assert.throws(() => app.service.updateSettings({ renameMaxLength: 10 }), /重命名最大字符数/);
    assert.throws(() => app.service.updateSettings({ renameMaxLength: 201 }), /重命名最大字符数/);
    assert.equal(app.service.updateSettings({ renameMaxLength: 80 }).settings.renameMaxLength, 80);
    const saved = app.service.updateSettings({ folderPerWork: true, folderTemplate: "{code} {title}", folderGroupBy: "label" });
    assert.equal(saved.settings.folderGroupBy, "label");
    assert.equal(saved.settings.folderPerWork, true);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("应用：仅启用厂牌分组、不启用独立作品文件夹，影片与输出进入厂牌目录", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-group-only-"));
  const mediaDir = path.join(tmp, "media");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, "old-source.mp4"), "demo");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const job = app.service.startScan(root.id);
    for (;;) {
      const j = app.service.getJob(job.id);
      if (["done", "failed"].includes(j.status)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const file = app.service.listFiles({}).files[0];
    const workId = app.service.store.upsertWork({ ...work, source: "bravo_works", sourceName: "BRAVO WORKS", externalId: "br-099", tags: [] }, "BRAVO WORKS");
    app.service.store.db.prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.99 WHERE id = ?").run(workId, file.id);
    app.service.http.buffer = async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: "image/jpeg" });
    app.service.updateSettings({
      folderPerWork: false,
      folderGroupBy: "label",
      renameEnabled: false,
      moveEnabled: false,
      downloadPoster: true,
      downloadFanart: false,
    });
    const applied = await app.service.applyFile(file.id, {});
    const targetDir = path.join(mediaDir, "BRAVO!");
    const targetVideo = path.join(targetDir, "old-source.mp4");
    assert.equal(applied.file.path, targetVideo);
    assert.ok(fs.existsSync(targetVideo));
    assert.ok(fs.existsSync(path.join(targetDir, "old-source.nfo")));
    assert.ok(fs.existsSync(path.join(targetDir, "old-source-poster.jpg")));
    assert.equal(applied.organization.folderName, null);
    assert.equal(applied.organization.groupName, "BRAVO!");
    assert.equal(fs.existsSync(path.join(mediaDir, "old-source.mp4")), false);
    assert.equal(app.service.listRoots().length, 1);
    assert.equal(app.service.getFileRow(file.id).path, targetVideo);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("应用：厂牌分组 + 独立作品文件夹 + 移动目标目录，影片/NFO/封面一起归档", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-folder-group-"));
  const mediaDir = path.join(tmp, "media");
  const organizedDir = path.join(tmp, "organized");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, "BR-099 恋するケツマン男子.mp4"), "demo");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const job = app.service.startScan(root.id);
    for (;;) {
      const j = app.service.getJob(job.id);
      if (["done", "failed"].includes(j.status)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const file = app.service.listFiles({}).files[0];
    const workId = app.service.store.upsertWork({ ...work, source: "bravo_works", sourceName: "BRAVO WORKS", externalId: "br-099", tags: [] }, "BRAVO WORKS");
    app.service.store.db.prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.99 WHERE id = ?").run(workId, file.id);
    app.service.http.buffer = async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: "image/jpeg" });
    app.service.updateSettings({
      folderPerWork: true,
      folderGroupBy: "label",
      folderTemplate: "{code} {title}",
      renameEnabled: true,
      renameTemplate: "{code} - {title}",
      moveEnabled: true,
      moveToDir: organizedDir,
      downloadPoster: true,
      downloadFanart: false,
    });
    const applied = await app.service.applyFile(file.id, {});
    const targetDir = path.join(organizedDir, "BRAVO!", "BR-099 + BRV-099 恋するケツマン男子");
    const targetVideo = path.join(targetDir, "BR-099 + BRV-099 - 恋するケツマン男子.mp4");
    assert.equal(applied.file.path, targetVideo);
    assert.ok(fs.existsSync(targetVideo));
    assert.ok(fs.existsSync(path.join(targetDir, "BR-099 + BRV-099 - 恋するケツマン男子.nfo")));
    assert.ok(fs.existsSync(path.join(targetDir, "BR-099 + BRV-099 - 恋するケツマン男子-poster.jpg")));
    assert.equal(fs.existsSync(path.join(mediaDir, "BR-099 恋するケツマン男子.mp4")), false);
    assert.ok(app.service.listRoots().some((r) => r.path === organizedDir));

    // 再次应用保持幂等。
    const again = await app.service.applyFile(file.id, {});
    assert.equal(again.file.path, targetVideo);
    assert.equal(again.organization.videoChanged, false);
    assert.equal(fs.readdirSync(targetDir).some((name) => name.includes("(2)")), false);

    // 切到番号系列分组后重新应用，会移动到 BR/作品文件夹。
    app.service.updateSettings({ folderGroupBy: "codeSeries" });
    const seriesApplied = await app.service.applyFile(file.id, {});
    assert.equal(seriesApplied.file.path, path.join(organizedDir, "BR", "BR-099 + BRV-099 恋するケツマン男子", "BR-099 + BRV-099 - 恋するケツマン男子.mp4"));
    assert.ok(fs.existsSync(seriesApplied.file.path));
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("应用：厂牌分组 + 系列子文件夹，跨来源与缺厂牌的同系列文件合并到同一目录", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-series-sub-"));
  const mediaDir = path.join(tmp, "media");
  const organizedDir = path.join(tmp, "organized");
  await fsp.mkdir(mediaDir, { recursive: true });
  await fsp.writeFile(path.join(mediaDir, "美尻犯IX.mp4"), "demo");
  await fsp.writeFile(path.join(mediaDir, "美尻犯XIV.mp4"), "demo");
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const root = await app.service.addRoot(mediaDir);
    const job = app.service.startScan(root.id);
    for (;;) {
      const j = app.service.getJob(job.id);
      if (["done", "failed"].includes(j.status)) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const files = app.service.listFiles({}).files;
    const specs = [
      {
        file: files.find((f) => f.filename === "美尻犯IX.mp4"),
        work: {
          source: "kotube",
          sourceName: "KO TUBE",
          externalId: "ko-tube-9",
          code: "",
          title: "【Secret Film】 美尻犯IX -淫肛密戯-",
          label: "Secret Film",
          studio: "KO COMPANY",
          series: "",
          tags: [],
        },
      },
      {
        file: files.find((f) => f.filename === "美尻犯XIV.mp4"),
        work: {
          source: "ko_shop",
          sourceName: "KO-SHOP",
          externalId: "ko-shop-14",
          code: "KSF147_DVD",
          title: "美尻犯 XIV",
          label: "",
          studio: "KOカンパニー",
          series: "美尻犯",
          tags: [],
        },
      },
    ];
    for (const spec of specs) {
      assert.ok(spec.file, "应扫描到文件");
      const workId = app.service.store.upsertWork(spec.work, spec.work.sourceName);
      app.service.store.db
        .prepare("UPDATE files SET matched_work_id = ?, match_status = 'ready', confidence = 0.99 WHERE id = ?")
        .run(workId, spec.file.id);
    }
    app.service.http.buffer = async () => ({ buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: "image/jpeg" });
    app.service.updateSettings({
      folderPerWork: false,
      folderGroupBy: "label",
      folderSeriesSubfolder: true,
      renameEnabled: false,
      moveEnabled: true,
      moveToDir: organizedDir,
      downloadPoster: false,
      downloadFanart: false,
    });
    const targetDir = path.join(organizedDir, "SECRET FILM", "美尻犯");
    for (const spec of specs) {
      const applied = await app.service.applyFile(spec.file.id, {});
      assert.deepEqual(applied.organization.groupPath, ["SECRET FILM", "美尻犯"]);
      assert.equal(applied.file.path, path.join(targetDir, spec.file.filename));
      assert.ok(fs.existsSync(applied.file.path));
    }
    assert.equal(fs.existsSync(path.join(mediaDir, "美尻犯IX.mp4")), false);
    assert.equal(fs.existsSync(path.join(mediaDir, "美尻犯XIV.mp4")), false);
    // 再次应用保持幂等，不会再多套一层。
    const again = await app.service.applyFile(specs[0].file.id, {});
    assert.equal(again.file.path, path.join(targetDir, "美尻犯IX.mp4"));
    assert.equal(again.organization.videoChanged, false);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("文件夹分类层级：按选定的类型与顺序生成 厂商/厂牌/系列 目录", () => {
  const base = path.resolve("library");
  const row = { path: path.join(base, "old.mp4"), filename: "old.mp4", ext: ".mp4" };
  const seriesWork = {
    code: "KDE057",
    title: "猥褻カメラ011",
    studio: "KO COMPANY",
    label: "DEEP",
    series: "猥褻カメラ",
    actors: [],
  };
  const three = buildOrganizationPlan({
    row,
    work: seriesWork,
    settings: { folderPerWork: false, folderGroupPath: ["studio", "label", "series"], seriesCounts: { 猥褻カメラ: 4 } },
  });
  assert.deepEqual(three.groupPath, ["KO VIDEO", "DEEP", "猥褻カメラ"]);
  assert.equal(three.folderGroupPath.join(">"), "studio>label>series");
  assert.equal(three.targetDir, path.join(base, "KO VIDEO", "DEEP", "猥褻カメラ"));
  assert.equal(three.groupName, "猥褻カメラ");

  const two = buildOrganizationPlan({
    row,
    work: seriesWork,
    settings: { folderPerWork: false, folderGroupPath: ["label", "series"], seriesCounts: { 猥褻カメラ: 4 } },
  });
  assert.deepEqual(two.groupPath, ["DEEP", "猥褻カメラ"]);

  // 只按系列分组时不要求“同系列多部作品”，自己就是最高一层。
  const seriesOnly = buildOrganizationPlan({
    row,
    work: seriesWork,
    settings: { folderPerWork: false, folderGroupPath: ["series"], seriesCounts: { 猥褻カメラ: 1 } },
  });
  assert.deepEqual(seriesOnly.groupPath, ["猥褻カメラ"]);

  // 顺序由用户决定：厂牌 → 厂商。
  const reversed = buildOrganizationPlan({
    row,
    work: { ...seriesWork, series: "" },
    settings: { folderPerWork: false, folderGroupPath: ["label", "studio"] },
  });
  assert.deepEqual(reversed.groupPath, ["DEEP", "KO VIDEO"]);

  // 重复类型只保留第一次；未启用作品文件夹时也不影响层级。
  const duplicated = buildOrganizationPlan({
    row,
    work: { ...seriesWork, series: "" },
    settings: { folderPerWork: false, folderGroupPath: ["label", "label", "studio"] },
  });
  assert.deepEqual(duplicated.groupPath, ["DEEP", "KO VIDEO"]);

  // 旧的 folderGroupBy + folderSeriesSubfolder 等价于 [folderGroupBy, "series"]。
  const legacy = buildOrganizationPlan({
    row,
    work: seriesWork,
    settings: { folderPerWork: false, folderGroupBy: "label", folderSeriesSubfolder: true, seriesCounts: { 猥褻カメラ: 4 } },
  });
  assert.deepEqual(legacy.groupPath, ["DEEP", "猥褻カメラ"]);
});

test("设置校验：文件夹分类层级可选 studio / label / series / codeSeries，最多三层", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-group-levels-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const saved = app.service.updateSettings({ folderGroupPath: ["studio", "series"] });
    assert.deepEqual(saved.settings.folderGroupPath, ["studio", "series"]);
    assert.equal(saved.settings.folderGroupBy, "studio");
    assert.equal(saved.settings.folderSeriesSubfolder, true);
    assert.throws(() => app.service.updateSettings({ folderGroupPath: ["studio", "bogus"] }), /文件夹分类层级/);
    assert.throws(() => app.service.updateSettings({ folderGroupPath: "studio" }), /必须是数组/);
    assert.throws(
      () => app.service.updateSettings({ folderGroupPath: ["studio", "label", "series", "codeSeries"] }),
      /最多三层/,
    );
    // 旧的单级设置仍可用，并同步成层级列表。
    const legacy = app.service.updateSettings({ folderGroupBy: "label", folderSeriesSubfolder: false });
    assert.deepEqual(legacy.settings.folderGroupPath, ["label"]);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("同一厂商/系列的不同写法合并到同一个目录", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-group-canon-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const sample = { title: "テスト", series: "", label: "", actors: [], tags: [] };
    app.service.store.upsertWork({ ...sample, source: "kotube", externalId: "a1", code: "KT-1", studio: "MEGA HUNK Ch" }, "KO TUBE");
    app.service.store.upsertWork({ ...sample, source: "kotube", externalId: "a2", code: "KT-2", studio: "MEGA HUNK Ch" }, "KO TUBE");
    app.service.store.upsertWork({ ...sample, source: "hunk_channel", externalId: "b1", code: "GV-1", studio: "HUNKオリジナル" }, "HUNK");
    app.service.store.upsertWork({ ...sample, source: "hunk_channel", externalId: "c1", code: "TR-1", studio: "TRANCE" }, "HUNK");
    app.service.store.upsertWork({ ...sample, source: "kotube", externalId: "d1", code: "KT-3", studio: "TRANCE VIDEO" }, "KO TUBE");
    app.service.store.upsertWork({ ...sample, source: "gvwiki", externalId: "e1", code: "GW-1", studio: "ディグオーバー Diggover" }, "GV Wi Ki");
    app.service.store.upsertWork({ ...sample, source: "gvwiki", externalId: "e2", code: "GW-2", studio: "Diggover ディグオーバー" }, "GV Wi Ki");
    app.service.store.upsertWork({ ...sample, source: "gvwiki", externalId: "e3", code: "GW-3", studio: "Healing Boy Movie" }, "GV Wi Ki");
    app.service.store.upsertWork({ ...sample, source: "gvwiki", externalId: "e4", code: "GW-4", studio: "HealingBoyMovie" }, "GV Wi Ki");
    app.service.store.upsertWork({ ...sample, source: "ko_shop", externalId: "f1", code: "KSF1", studio: "KOカンパニー", label: "Secret Film" }, "KO-SHOP");
    app.service.store.upsertWork({ ...sample, source: "kotube", externalId: "f2", code: "KT-4", studio: "KO COMPANY", label: "Secret Film" }, "KO TUBE");
    app.service.store.upsertWork({ ...sample, source: "gvwiki", externalId: "g1", code: "GW-5", series: "Raoh" }, "GV Wi Ki");
    app.service.store.upsertWork({ ...sample, source: "gvwiki", externalId: "g2", code: "GW-6", series: "RAOH" }, "GV Wi Ki");
    const settings = app.service.getOrganizationSettings();
    const group = (work, mode) => resolveFolderGroupName(work, mode, settings);
    assert.equal(group({ label: "", studio: "MEGA HUNK Ch" }, "studio"), group({ label: "", studio: "HUNKオリジナル" }, "studio"));
    assert.equal(group({ label: "", studio: "TRANCE" }, "studio"), group({ label: "", studio: "TRANCE VIDEO" }, "studio"));
    assert.equal(
      group({ label: "", studio: "ディグオーバー Diggover" }, "studio"),
      group({ label: "", studio: "Diggover ディグオーバー" }, "studio"),
    );
    assert.equal(group({ label: "", studio: "Healing Boy Movie" }, "studio"), group({ label: "", studio: "HealingBoyMovie" }, "studio"));
    assert.equal(group({ label: "", studio: "KOカンパニー" }, "label"), "KO VIDEO");
    assert.equal(group({ title: "dummy", series: "Raoh" }, "series"), group({ title: "dummy", series: "RAOH" }, "series"));
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test("界面：文件夹分类层级提供三档下拉（厂商 / 厂牌 / 作品系列 / 番号系列）", () => {
  const appJs = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "web", "app.js"), "utf8");
  assert.match(appJs, /FOLDER_GROUP_LEVEL_OPTIONS = \[/);
  assert.match(appJs, /厂商（studio）/);
  assert.match(appJs, /厂牌（label）/);
  assert.match(appJs, /作品系列（series）/);
  assert.match(appJs, /番号系列/);
  assert.match(appJs, /id: `settings-folder-level-\$\{index \+ 1\}`/);
  assert.match(appJs, /state\.settingsDraft\.folderGroupPath = picked/);
});
