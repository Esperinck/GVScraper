import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { createProvider, info, normalizeCode, supportsUrl } from "../src/providers/hunk.js";

const fixture = (name) => readFileSync(new URL(`./fixtures/hunk/${name}`, import.meta.url), "utf8");
const F = {
  searchCode: fixture("search_GV-AI0104.html"),
  searchName: fixture("search_akito.html"),
  searchEmpty: fixture("search_empty.html"),
  detailAi: fixture("detail_GV-AI0104.html"),
  detailGad: fixture("detail_GAD-001.html"),
  detailCr: fixture("detail_CR-0961_DL.html"),
  detailOav: fixture("detail_GV-OAV1392.html"),
  detailMissing: fixture("detail_missing.html"),
};

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" };

function htmlResponse(html, status = 200, statusText = undefined) {
  return new Response(html, { status, statusText, headers: HTML_HEADERS });
}

/** 记录每次请求的时间、并发数与参数；fixture 全部从本地读取。 */
function createResponder(routes = {}) {
  const calls = [];
  const stats = { active: 0, maxActive: 0 };
  async function fetchImpl(url, init = {}) {
    const target = new URL(String(url));
    const call = {
      url: String(url),
      method: init.method || "GET",
      headers: init.headers || {},
      startedAt: performance.now(),
      finishedAt: null,
    };
    calls.push(call);
    stats.active += 1;
    stats.maxActive = Math.max(stats.maxActive, stats.active);
    try {
      await Promise.resolve();
      let html;
      if (target.pathname === "/search.php") {
        html = typeof routes.search === "function" ? routes.search(target.searchParams.get("s"), target) : routes.search;
      } else if (target.pathname === "/movie_detail.php") {
        const code = target.searchParams.get("code");
        html = typeof routes.details === "function" ? routes.details(code) : routes.details?.[code];
      }
      return typeof html === "string"
        ? htmlResponse(html)
        : htmlResponse("<html><body>not found</body></html>", 404, "Not Found");
    } finally {
      call.finishedAt = performance.now();
      stats.active -= 1;
    }
  }
  return { fetchImpl, calls, stats };
}

function makeProvider(routes, options = {}) {
  const mock = createResponder(routes);
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, ...options });
  return { provider, ...mock };
}

test("info 与 supportsUrl：官方来源元数据、仅接受 hunk-ch.com 域名", () => {
  assert.equal(info.id, "hunk_channel");
  assert.equal(info.name, "HUNK CHANNEL");
  assert.equal(info.homepage, "https://www.hunk-ch.com/");
  assert.equal(info.mode, "按需查询");
  assert.equal(info.kind, "official");
  assert.deepEqual([...info.hosts], ["www.hunk-ch.com", "hunk-ch.com"]);
  assert.ok(info.description.length > 0);
  for (const prefix of ["GVAI", "GV", "GAD", "GMS", "HUNK", "CR"]) {
    assert.ok(info.codePrefixes.includes(prefix), `codePrefixes 应包含 ${prefix}`);
  }
  assert.ok(info.codePrefixes.includes("SB"), "codePrefixes 应包含 STR8 BOYS 的 SB");
  assert.ok(info.titleKeywords.includes("STR8 BOYS"));
  assert.ok(Array.isArray(info.titleKeywords) && info.titleKeywords.length > 0);

  const provider = createProvider({ delayMs: 0, fetchImpl: async () => htmlResponse("") });
  assert.equal(provider.info, info);
  assert.equal(typeof provider.search, "function");
  assert.equal(typeof provider.fetchDetail, "function");
  assert.equal(provider.supportsUrl, supportsUrl);

  for (const url of [
    "https://www.hunk-ch.com/movie_detail.php?code=GV-AI0104",
    "http://hunk-ch.com/",
    "https://hunk-ch.com/movie_detail.php?code=GAD-001&search_flag=all",
    "https://WWW.HUNK-CH.COM/search.php?s=彰人",
    "http://www.hunk-ch.com:8080/",
    new URL("https://www.hunk-ch.com/movie_detail.php?code=GAD-001"),
  ]) {
    assert.equal(supportsUrl(url), true, `应接受 ${String(url)}`);
  }
  for (const url of [
    "https://sub.hunk-ch.com/movie_detail.php?code=GAD-001",
    "https://www.hunk-ch.com.evil.example/movie_detail.php?code=GAD-001",
    "https://evil-hunk-ch.com/",
    "https://evil.example/?next=https://www.hunk-ch.com/",
    "https://www.hunk-ch.com@evil.example/",
    "https://user:pass@www.hunk-ch.com/movie_detail.php?code=GAD-001",
    "ftp://www.hunk-ch.com/movie_detail.php?code=GAD-001",
    "javascript:alert(1)",
    "/movie_detail.php?code=GAD-001",
    "www.hunk-ch.com/movie_detail.php?code=GAD-001",
    "not a url",
    "",
    null,
    undefined,
    123,
  ]) {
    assert.equal(supportsUrl(url), false, `应拒绝 ${String(url)}`);
  }
});

test("normalizeCode 去掉 _DL 等销售后缀并规范化大小写，保留番号内部连字符", () => {
  assert.equal(normalizeCode("CR-0961_DL"), "CR-0961");
  assert.equal(normalizeCode("cr-0961_dl"), "CR-0961");
  assert.equal(normalizeCode("GV-AI0104"), "GV-AI0104");
  assert.equal(normalizeCode("ＧＶ－ＡＩ０１０４"), "GV-AI0104");
  assert.equal(normalizeCode("gad-001"), "GAD-001");
  assert.equal(normalizeCode("SET-BAKI010"), "SET-BAKI010");
  assert.equal(normalizeCode("ABC_DVD"), "ABC");
  assert.equal(normalizeCode("ABC_BD"), "ABC");
  assert.equal(normalizeCode("ABC_BLURAY"), "ABC");
  assert.equal(normalizeCode("ABC_DOWNLOAD"), "ABC");
  assert.equal(normalizeCode("ABC_DVD_EXTRA"), "ABC_DVD_EXTRA");
  assert.equal(normalizeCode(""), "");
});

test("fetchDetail(GAD-001)：解析完整 NormalizedWork、实体、剧情换行与样例图", async () => {
  const mock = makeProvider({ details: { "GAD-001": F.detailGad } }, { userAgent: "GVScraper-Test/1.0" });
  const work = await mock.provider.fetchDetail(
    "https://www.hunk-ch.com/movie_detail.php?code=GAD-001&search_flag=all&utm_source=test#gallery",
  );

  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://www.hunk-ch.com/movie_detail.php?code=GAD-001");
  assert.equal(mock.calls[0].method, "GET");
  assert.equal(mock.calls[0].headers["User-Agent"], "GVScraper-Test/1.0");
  assert.equal(mock.calls[0].headers["Accept-Language"], "ja,en;q=0.8");
  assert.equal(mock.stats.maxActive, 1);

  assert.deepEqual(Object.keys(work).sort(), [
    "actors",
    "code",
    "coverUrl",
    "director",
    "externalId",
    "fanartUrl",
    "label",
    "originalTitle",
    "plot",
    "rating",
    "raw",
    "releaseDate",
    "runtime",
    "sampleImages",
    "series",
    "source",
    "sourceUrl",
    "studio",
    "tags",
    "title",
  ]);
  assert.equal(work.source, "hunk_channel");
  assert.equal(work.externalId, "GAD-001");
  assert.equal(work.code, "GAD-001");
  assert.equal(work.sourceUrl, "https://www.hunk-ch.com/movie_detail.php?code=GAD-001");
  assert.equal(
    work.title,
    "【HUNKオリジナル：Full HD】20周年企画!!『スーパーコラボ!!明宏(凹)×克巳(凸)』今年最大の奇跡のコラボ実現!!!【配信限定】",
  );
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.releaseDate, "2026-12-04");
  assert.equal(work.runtime, 44);
  assert.equal(work.studio, "HUNKオリジナル");
  assert.equal(work.label, "");
  assert.equal(work.series, "");
  assert.equal(work.director, "");
  assert.equal(work.rating, null);
  assert.equal(work.coverUrl, "https://www.hunk-ch.com/video/img/gad/gad-001/gad-001_top.jpg");
  assert.equal(work.fanartUrl, "https://www.hunk-ch.com/video/img/gad/gad-001/gad-001_big01.jpg");
  assert.equal(work.sampleImages.length, 15);
  assert.equal(work.sampleImages[0], work.fanartUrl);
  assert.equal(work.sampleImages.at(-1), "https://www.hunk-ch.com/video/img/gad/gad-001/gad-001_big15.jpg");
  assert.equal(new Set(work.sampleImages).size, work.sampleImages.length);
  assert.ok(!work.sampleImages.includes(work.coverUrl));
  assert.deepEqual(work.tags, [
    "男女カラミ",
    "モデル同士",
    "マッチョ",
    "ノンケ",
    "巨根",
    "体育会系",
    "温泉、お風呂",
    "Full HD",
  ]);
  assert.deepEqual(work.actors, [], "公开详情页没有演员字段，不把标题里的人名当作演员");
  assert.ok(work.plot.startsWith("20周年企画『スーパーコラボ!!第六弾』遂に奇跡のコラボが実現!!"));
  assert.ok(work.plot.endsWith("本編メインモデルに目隠しはございません。"));
  assert.ok(work.plot.includes("\n\n"));
  assert.doesNotMatch(work.plot, /<br|&nbsp;|<\/?[a-z]|videoplayer|この作品の関連無料動画/i);
  assert.deepEqual(work.raw, { code: "GAD-001", rawTitle: work.title, brand: "HUNKオリジナル" });
});

test("fetchDetail(CR-0961_DL)：externalId 保留站点原始 code，归一化番号去掉 _DL", async () => {
  const mock = makeProvider({ details: { "CR-0961_DL": F.detailCr } });
  const work = await mock.provider.fetchDetail("CR-0961_DL");

  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url, "https://www.hunk-ch.com/movie_detail.php?code=CR-0961_DL");
  assert.equal(work.externalId, "CR-0961_DL");
  assert.equal(work.code, "CR-0961");
  assert.equal(work.sourceUrl, "https://www.hunk-ch.com/movie_detail.php?code=CR-0961_DL");
  assert.equal(
    work.title,
    "【CRUISING：Full HD】ソクハメ!!vol.810 イケメンアメフトマッチョの篤弥(あつや)くん25歳!!暴発しても萎えないチンコで激しくてエロいSEXを見せつける!!【生ハメ】",
  );
  assert.equal(work.releaseDate, "2026-12-11");
  assert.equal(work.runtime, 37);
  assert.equal(work.studio, "CRUISING");
  assert.deepEqual(work.tags, ["男女カラミ", "生挿入(男×女)", "マッチョ", "ノンケ", "体育会系", "Full HD"]);
  assert.equal(work.coverUrl, "https://www.hunk-ch.com/video/img/cr/cr-0961_dl/cr-0961_dl_top.jpg");
  assert.equal(work.sampleImages.length, 15);
  assert.equal(work.sampleImages.at(-1), "https://www.hunk-ch.com/video/img/cr/cr-0961_dl/cr-0961_dl_big15.jpg");
  assert.ok(work.plot.endsWith("本編メインモデルに目隠しはございません。"));
  assert.deepEqual(work.actors, []);
  assert.deepEqual(work.raw, { code: "CR-0961_DL", rawTitle: work.title, brand: "CRUISING" });
});

test("fetchDetail(GV-OAV1392)：长时长与多段剧情换行正常", async () => {
  const mock = makeProvider({ details: { "GV-OAV1392": F.detailOav } });
  const work = await mock.provider.fetchDetail("GV-OAV1392");

  assert.equal(work.runtime, 270);
  assert.equal(work.releaseDate, "2026-12-24");
  assert.equal(work.studio, "HUNKオリジナル");
  assert.equal(work.coverUrl, "https://www.hunk-ch.com/video/img/gv/gv-oav1392/gv-oav1392_top.jpg");
  assert.equal(work.sampleImages.length, 10);
  assert.deepEqual(work.tags, ["オナニー", "マッチョ", "ガッチリ筋肉質", "スジ筋", "ノンケ", "巨根", "体育会系", "Full HD"]);
  assert.ok(work.plot.startsWith("歴代の超人気モデル達がローションをバトンに"));
  assert.ok(work.plot.includes("\n宏翔(ひろと)、一世(いっせい)"));
  assert.ok(work.plot.endsWith("既婚ノンケXのみ顔にモザイクがございます。"));
  assert.doesNotMatch(work.plot, /\n{3,}/);
});

test("search 番号查询：解析真实搜索页、按 limit 取候选并补全详情", async () => {
  const mock = makeProvider({
    search: (keyword) => (keyword === "GV-AI0104" ? F.searchCode : F.searchEmpty),
    details: { "GV-AI0104": F.detailAi },
  });
  const works = await mock.provider.search("GV-AI0104", { limit: 8 });

  assert.equal(works.length, 1);
  assert.deepEqual(mock.calls.map((call) => call.url), [
    "https://www.hunk-ch.com/search.php?s=GV-AI0104&fromSearch=on",
    "https://www.hunk-ch.com/movie_detail.php?code=GV-AI0104",
  ]);
  assert.equal(mock.calls[0].method, "GET");
  assert.equal(mock.stats.maxActive, 1);

  const work = works[0];
  assert.equal(work.source, "hunk_channel");
  assert.equal(work.externalId, "GV-AI0104");
  assert.equal(work.code, "GV-AI0104");
  assert.equal(work.sourceUrl, "https://www.hunk-ch.com/movie_detail.php?code=GV-AI0104");
  assert.ok(work.title.startsWith("【GAMES：Full HD】AIにシナリオを作らせてみた！"));
  assert.equal(work.releaseDate, "2026-12-05");
  assert.equal(work.runtime, 49);
  assert.equal(work.studio, "G＠MES");
  assert.equal(work.coverUrl, "https://www.hunk-ch.com/video/img/gv/gv-ai0104/gv-ai0104_top.jpg");
  assert.equal(work.fanartUrl, "https://www.hunk-ch.com/video/img/gv/gv-ai0104/gv-ai0104_big01.jpg");
  assert.equal(work.sampleImages.length, 15);
  assert.deepEqual(work.tags, [
    "カラミ",
    "複数",
    "生掘り",
    "中出し",
    "マッチョ",
    "ガッチリ筋肉質",
    "スジ筋",
    "巨根",
    "体育会系",
    "Full HD",
  ]);
  assert.ok(work.plot.startsWith("「雄穴中出し」のシナリオをもしAIが作ったら"));
  assert.deepEqual(work.actors, []);
});

test("search 省略 GV- 前缀的 G@MES 编号会自动补成站点官方写法", async () => {
  const mock = makeProvider({
    search: (keyword) => (keyword === "GV-AI0104" ? F.searchCode : F.searchEmpty),
    details: { "GV-AI0104": F.detailAi },
  });
  const works = await mock.provider.search("AI0104", { limit: 1 });
  assert.equal(works.length, 1);
  assert.equal(
    mock.calls[0].url,
    "https://www.hunk-ch.com/search.php?s=GV-AI0104&fromSearch=on",
  );
});

test("search 标题查询：相关度把标题命中项排前，详情失败时保留搜索页真实线索", async () => {
  const mock = makeProvider({
    search: F.searchName,
    details: { "GV-AI0104": F.detailAi },
  });
  const works = await mock.provider.search("彰人", { limit: 2 });

  assert.equal(
    mock.calls[0].url,
    "https://www.hunk-ch.com/search.php?s=%E5%BD%B0%E4%BA%BA&fromSearch=on",
  );
  assert.deepEqual(works.map((work) => work.externalId), ["GV-AI0104", "GV-OAV1383"]);
  assert.equal(mock.calls.length, 3, "搜索 1 次 + 前两条详情各 1 次");
  assert.deepEqual(
    mock.calls.slice(1).map((call) => call.url),
    [
      "https://www.hunk-ch.com/movie_detail.php?code=GV-AI0104",
      "https://www.hunk-ch.com/movie_detail.php?code=GV-OAV1383",
    ],
  );

  const first = works[0];
  assert.equal(first.code, "GV-AI0104");
  assert.equal(first.runtime, 49);
  assert.match(first.coverUrl, /gv-ai0104_top\.jpg$/);

  const fallback = works[1];
  assert.equal(fallback.code, "GV-OAV1383");
  assert.equal(fallback.title, "【HUNKオリジナル：Full HD】小麦肌に競パンがエロすぎる彰人(あきひと)が容赦ない生激掘りにビン勃ち快感雄射精!!【生掘り】");
  assert.equal(fallback.sourceUrl, "https://www.hunk-ch.com/movie_detail.php?code=GV-OAV1383");
  assert.equal(fallback.coverUrl, "https://www.hunk-ch.com/video/img/gv/gv-oav1383/gv-oav1383_pickup01.jpg");
  assert.equal(fallback.releaseDate, "2026-11-20");
  assert.equal(fallback.plot, "", "详情缺失时不把截断的列表简介当成完整剧情");
  assert.ok(fallback.raw.summary.startsWith("色黒スジ筋に赤い競パンが似合いすぎる彰人!!"));
  assert.ok(fallback.raw.summary.endsWith("..."));
  assert.match(fallback.raw.detailError, /HTTP 404/);
  assert.deepEqual(fallback.actors, []);
  assert.deepEqual(fallback.tags, []);
  assert.deepEqual(fallback.sampleImages, []);
});

test("search 默认 limit=8、limit<=0 与空关键词都不编造作品", async () => {
  const mock = makeProvider({ search: F.searchName, details: { "GV-AI0104": F.detailAi } });
  const works = await mock.provider.search("彰人");
  assert.equal(works.length, 8, "默认 limit 为 8");
  assert.equal(new Set(works.map((work) => work.externalId)).size, 8);
  assert.equal(works[0].externalId, "GV-AI0104");
  assert.equal(mock.calls[0].url, "https://www.hunk-ch.com/search.php?s=%E5%BD%B0%E4%BA%BA&fromSearch=on");
  assert.equal(mock.calls.length, 9, "搜索 1 次 + 前 8 条详情各 1 次");
  assert.ok(works.some((work) => work.raw.detailError), "未知详情应回退为列表线索");

  const idle = makeProvider({ search: F.searchCode, details: { "GV-AI0104": F.detailAi } });
  assert.deepEqual(await idle.provider.search("   "), []);
  assert.deepEqual(await idle.provider.search(null), []);
  assert.deepEqual(await idle.provider.search(undefined), []);
  assert.deepEqual(await idle.provider.search("GV-AI0104", { limit: 0 }), []);
  assert.deepEqual(await idle.provider.search("GV-AI0104", { limit: -3 }), []);
  assert.equal(idle.calls.length, 0);
});

test("search 无结果返回 []，不请求详情", async () => {
  const mock = makeProvider({ search: F.searchEmpty });
  assert.deepEqual(await mock.provider.search("zzzz-no-such-hunk-20261226"), []);
  assert.equal(mock.calls.length, 1);
  assert.equal(
    mock.calls[0].url,
    "https://www.hunk-ch.com/search.php?s=zzzz-no-such-hunk-20261226&fromSearch=on",
  );
});

test("fetchDetail 拒绝空值、站外域名、非详情页与非法番号，且不发起请求", async () => {
  const mock = makeProvider({ details: { "GAD-001": F.detailGad } });
  const badRefs = [
    "",
    "   ",
    null,
    undefined,
    123,
    "GAD 001",
    "GAD/001",
    "../GAD-001",
    "GAD-001?x",
    "https://evil.example/movie_detail.php?code=GAD-001",
    "https://sub.hunk-ch.com/movie_detail.php?code=GAD-001",
    "ftp://www.hunk-ch.com/movie_detail.php?code=GAD-001",
    "https://user:pass@www.hunk-ch.com/movie_detail.php?code=GAD-001",
    "https://www.hunk-ch.com/search.php?s=GAD-001",
    "https://www.hunk-ch.com/",
    "https://www.hunk-ch.com/movie_detail.php",
    "https://www.hunk-ch.com/movie_detail.php?code=",
    "https://www.hunk-ch.com/movie_detail.php?code=bad%2Fcode",
    "https://www.hunk-ch.com/movie_detail.php?code=bad%20code",
  ];
  for (const ref of badRefs) {
    await assert.rejects(mock.provider.fetchDetail(ref), Error, `应拒绝 ${String(ref)}`);
  }
  assert.equal(mock.calls.length, 0);
});

test("HTTP 错误可读、失败不污染缓存且后续请求仍可执行；ERROR 页不当作作品", async () => {
  let attempts = 0;
  const flaky = createProvider({
    delayMs: 0,
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) {
        return htmlResponse("service unavailable", 503, "Service Unavailable");
      }
      return htmlResponse(F.detailGad);
    },
  });
  await assert.rejects(flaky.fetchDetail("GAD-001"), (error) => {
    assert.match(error.message, /HTTP 503 Service Unavailable/);
    assert.equal(error.status, 503);
    return true;
  });
  const recovered = await flaky.fetchDetail("GAD-001");
  assert.equal(recovered.code, "GAD-001");
  assert.equal(attempts, 2, "第一次失败不应写缓存，第二次应重新请求并成功");

  let errorPageRequests = 0;
  const errorPage = createProvider({
    delayMs: 0,
    fetchImpl: async () => {
      errorPageRequests += 1;
      return htmlResponse(F.detailMissing);
    },
  });
  await assert.rejects(errorPage.fetchDetail("ZZZ-999"), /未找到作品：ZZZ-999/);
  await assert.rejects(errorPage.fetchDetail("ZZZ-999"), /未找到作品：ZZZ-999/);
  assert.equal(errorPageRequests, 2, "错误页也不应进入缓存");
});

test("可注入 cache：搜索列表、详情补全与显式详情共用缓存，返回对象互相隔离", async () => {
  const cache = new Map();
  const mock = makeProvider(
    { search: F.searchName, details: { "GV-AI0104": F.detailAi } },
    { cache },
  );
  const first = await mock.provider.search("彰人", { limit: 1 });
  assert.equal(first.length, 1);
  assert.equal(mock.calls.length, 2, "列表 1 次 + GV-AI0104 详情 1 次");
  assert.equal(cache.size, 2);

  const second = await mock.provider.search("彰人", { limit: 1 });
  assert.deepEqual(second, first);
  assert.notEqual(second[0], first[0], "每次返回副本，调用方修改不会污染缓存");
  assert.equal(mock.calls.length, 2, "相同查询与 limit 命中缓存");

  first[0].tags.push("MUTATED");
  first[0].sampleImages.push("https://example.invalid/x.jpg");
  first[0].raw.code = "MUTATED";
  const third = await mock.provider.search("彰人", { limit: 1 });
  assert.deepEqual(third, second);
  const direct = await mock.provider.fetchDetail("GV-AI0104");
  assert.deepEqual(direct, second[0]);
  assert.equal(mock.calls.length, 2);
});

test("同一 provider 实例串行请求，相邻请求间隔不小于 delayMs", async () => {
  const delayMs = 60;
  const mock = makeProvider(
    {
      details: {
        "GAD-001": F.detailGad,
        "CR-0961_DL": F.detailCr,
        "GV-OAV1392": F.detailOav,
      },
    },
    { delayMs },
  );
  const started = performance.now();
  const works = await Promise.all([
    mock.provider.fetchDetail("GAD-001"),
    mock.provider.fetchDetail("CR-0961_DL"),
    mock.provider.fetchDetail("GV-OAV1392"),
  ]);
  const elapsed = performance.now() - started;

  assert.deepEqual(works.map((work) => work.externalId), ["GAD-001", "CR-0961_DL", "GV-OAV1392"]);
  assert.equal(mock.calls.length, 3);
  assert.equal(mock.stats.maxActive, 1, "不应并发抓取");
  for (let index = 1; index < mock.calls.length; index += 1) {
    const gap = mock.calls[index].startedAt - mock.calls[index - 1].finishedAt;
    assert.ok(gap >= delayMs - 10, `请求 ${index} 与上一请求间隔 ${gap.toFixed(1)}ms，应至少约 ${delayMs}ms`);
  }
  assert.ok(elapsed >= 2 * (delayMs - 10), `三次请求总耗时 ${elapsed.toFixed(1)}ms，应包含两次限速等待`);
});

test("默认限速为 900ms", async () => {
  const mock = createResponder({ details: { "GAD-001": F.detailGad, "CR-0961_DL": F.detailCr } });
  const provider = createProvider({ fetchImpl: mock.fetchImpl });
  await Promise.all([provider.fetchDetail("GAD-001"), provider.fetchDetail("CR-0961_DL")]);

  assert.equal(mock.calls.length, 2);
  assert.equal(mock.stats.maxActive, 1);
  const gap = mock.calls[1].startedAt - mock.calls[0].finishedAt;
  assert.ok(gap >= 850, `默认请求间隔 ${gap.toFixed(1)}ms，应接近 900ms`);
  assert.ok(gap < 2500, `默认请求间隔 ${gap.toFixed(1)}ms，不应出现异常长等待`);
});

test("STR8 BOYS：SBM-0578 / SB-K0204 等文件名写法归一为 HUNK 的 SB-X 写法", async () => {
  for (const [keyword, expected] of [
    ["SBM-0578", "SB-M0578"],
    ["SBM0578", "SB-M0578"],
    ["SBK-0204", "SB-K0204"],
    ["SBM-0528D", "SB-M0528D"],
  ]) {
    const mock = makeProvider({ search: F.searchEmpty });
    await mock.provider.search(keyword, { limit: 2 });
    assert.equal(
      mock.calls[0].url,
      `https://www.hunk-ch.com/search.php?s=${encodeURIComponent(expected)}&fromSearch=on`,
      keyword,
    );
  }
});
