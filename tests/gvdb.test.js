// GVDB provider 离线测试：全部使用本地 fixture 与注入的 fetchImpl，不访问外网。

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createProvider, GvdbError, info, parseActorPage, supportsUrl } from "../src/providers/gvdb.js";

const FIXTURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "gvdb");

// 真实页面裁剪后的 fixture 映射；未命中的搜索返回空结果页（search_zzzz）。
const FIXTURES = {
  "search:KG532": "search_KG532.html",
  "search:COCODV546": "search_COCODV546.html",
  "search:COAT1906": "search_COCODV546.html",
  "search:PDR19": "search_PDR19.html",
  "search:KPAN019": "search_KPAN019.html",
  "search:城志郎": "search_actor_joshiro.html",
  "search:Joshiro": "search_actor_joshiro.html",
  "actor:150702": "actor_150702.html",
  "actor:151476": "actor_151476.html",
  "actor:151825": "actor_151825.html",
  "actor:149664": "actor_149664.html",
  "actor:134371": "actor_134371.html",
  "actor:157351": "actor_157351.html",
  "actor:156289": "actor_156289.html",
  "actor:150883": "actor_150883.html",
  "actor:118052": "actor_118052.html",
  "actor:5066": "actor_5066.html",
  "actor:4363": "actor_4363.html",
  "actor:3590": "actor_3590.html",
  "actor:4119": "actor_4119.html",
  "actor:5624": "actor_5624.html",
  "actor:5485": "actor_5485.html",
};

function makeFetch({ responses = FIXTURES, unknownSearch = "search_zzzz.html", override = null } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (override) {
      const response = await override(String(url));
      if (response) return response;
    }
    const parsed = new URL(String(url));
    let file = null;
    if (parsed.pathname === "/" && parsed.searchParams.has("s")) {
      file = responses[`search:${parsed.searchParams.get("s")}`] || unknownSearch;
    } else {
      const match = /^\/(\d+)\/$/.exec(parsed.pathname);
      if (match) file = responses[`actor:${match[1]}`] || null;
    }
    if (!file) return { ok: false, status: 404, statusText: "Not Found", text: async () => "not found" };
    const html = fs.readFileSync(path.join(FIXTURE_DIR, file), "utf8");
    return { ok: true, status: 200, statusText: "OK", text: async () => html };
  };
  return { fetchImpl, calls };
}

function newProvider(options = {}) {
  const mock = makeFetch(options);
  const provider = createProvider({ fetchImpl: mock.fetchImpl, delayMs: 0, cache: new Map() });
  return { provider, ...mock };
}

test("info 与 supportsUrl：只接受 md.gvdb.org / gvdb.org", () => {
  assert.equal(info.id, "gvdb");
  assert.equal(info.kind, "database");
  assert.equal(info.name, "GVDB");
  assert.equal(info.homepage, "https://md.gvdb.org/");
  assert.deepEqual([...info.hosts], ["md.gvdb.org", "gvdb.org"]);

  assert.equal(supportsUrl("https://md.gvdb.org/?s=KG532"), true);
  assert.equal(supportsUrl("https://md.gvdb.org/150702/"), true);
  assert.equal(supportsUrl("http://md.gvdb.org/150702/"), true);
  assert.equal(supportsUrl("https://gvdb.org/"), true);
  assert.equal(supportsUrl(new URL("https://md.gvdb.org/150702/")), true);

  assert.equal(supportsUrl("https://md.gvdb.org.evil.example/150702/"), false);
  assert.equal(supportsUrl("https://evil.example/?s=KG532"), false);
  assert.equal(supportsUrl("ftp://md.gvdb.org/150702/"), false);
  assert.equal(supportsUrl("javascript:alert(1)"), false);
  assert.equal(supportsUrl(""), false);
  assert.equal(supportsUrl(null), false);
});

test("按番号搜索 KG532：摘要与演员页合并出 5 位演员", async () => {
  const { provider, calls } = newProvider();
  const works = await provider.search("KG532");
  assert.equal(works.length, 1);

  const work = works[0];
  assert.equal(work.source, "gvdb");
  assert.equal(work.externalId, "gvdb:KG532");
  assert.equal(work.code, "KG532");
  assert.equal(work.title, "DGS -男子学園スポーツ特待生-");
  assert.equal(work.originalTitle, work.title);
  assert.equal(work.releaseDate, null); // 只有年月，不伪造具体日
  assert.equal(work.raw.releaseMonth, "2027-01");
  assert.equal(work.studio, "KO-VIDEO");
  assert.equal(work.label, "");
  assert.deepEqual(work.raw.codes, ["KG532"]);
  assert.deepEqual(work.tags, ["KO-VIDEO"]);
  assert.deepEqual(work.actors.map((actor) => actor.name), [
    "ごう Go",
    "しんた Shinta",
    "北尾慎吾 (しんご) Kitao Shingo",
    "斎藤士熊 / 斉藤士熊 (しぐま) Saito Shiguma",
    "敦貴 (あつき) Atsuki",
  ]);
  assert.equal(work.coverUrl, "");
  assert.equal(work.fanartUrl, "");
  assert.deepEqual(work.sampleImages, []);
  assert.equal(work.sourceUrl, "https://md.gvdb.org/?s=KG532");

  // 1 次搜索 + 3 个摘要被截断的演员页
  assert.ok(calls.includes("https://md.gvdb.org/?s=KG532"));
  for (const id of ["157351", "156289", "150883"]) {
    assert.ok(calls.includes(`https://md.gvdb.org/${id}/`), `应抓取演员页 ${id}`);
  }
  assert.equal(calls.length, 4);
});

test("COCODV546：多番号条目合并、演员头像不当封面、厂牌分组进 studio/label/tags", async () => {
  const { provider, calls } = newProvider();
  const works = await provider.search("COCODV546");
  assert.equal(works.length, 1);

  const work = works[0];
  assert.equal(work.externalId, "gvdb:COCODV546");
  assert.equal(work.code, "COCODV546");
  assert.deepEqual(work.raw.codes, ["COCODV546", "COAT1906"]);
  assert.equal(work.title, "べっちょりムレムレ汗だくサウナ痴漢 vol.4");
  assert.equal(work.raw.releaseMonth, "2025-09");
  assert.equal(work.studio, "CLUB CK COAT");
  assert.equal(work.label, "Men's Eros メンズエロマ");
  assert.ok(work.tags.includes("CLUB CK COAT"));
  assert.ok(work.tags.includes("Men's Eros メンズエロマ"));

  const actorNames = work.actors.map((actor) => actor.name).sort();
  assert.deepEqual(actorNames, [
    "内山雄平 Uchiyama Yuhei (内山部長 Manager Mr.Uchiyama)",
    "城志郎 Joshiro",
    "サッカー部員 Soccer Player",
    "濱村 仁 (じん ) Hamamura Jin",
    "美形陸上部大学生20才 Beautiful Track and Field Student",
    "野球選手 Baseball Player",
  ].sort());

  // 演员页头像在 /wp-content/uploads/ 下；作品封面必须留空，不能回落到头像。
  assert.equal(work.coverUrl, "");
  assert.equal(work.fanartUrl, "");
  assert.deepEqual(work.sampleImages, []);
  assert.equal(work.raw.actorIds.length, 6);
  for (const id of ["151476", "151825", "149664", "134371"]) {
    assert.ok(calls.includes(`https://md.gvdb.org/${id}/`), `应抓取演员页 ${id}`);
  }
  assert.equal(calls.length, 5); // 1 次搜索 + 4 个演员页
});

test("COAT1906 命中同一作品（多番号条目的第二个番号）", async () => {
  const { provider } = newProvider();
  const works = await provider.search("COAT1906");
  assert.equal(works.length, 1);
  assert.equal(works[0].code, "COCODV546");
  assert.ok(works[0].raw.codes.includes("COAT1906"));
  assert.equal(works[0].title, "べっちょりムレムレ汗だくサウナ痴漢 vol.4");
  assert.equal(works[0].actors.length, 6);
});

test("PDR-019：补零、连字符与 raw.codes 显式别名聚合为同一作品", async () => {
  const { provider, calls } = newProvider();
  const works = await provider.search("PDR-019");
  assert.equal(works.length, 1);

  const work = works[0];
  assert.equal(work.code, "KPAN019"); // GVDB 条目的首个番号
  assert.deepEqual(work.raw.codes, ["KPAN019", "PDR19"]);
  assert.equal(work.title, "赤い糸");
  assert.equal(work.raw.releaseMonth, "2015-09");
  assert.equal(work.studio, "KO-VIDEO");
  assert.deepEqual(work.actors.map((actor) => actor.name).sort(), [
    "かなで Kanade",
    "豊崎由弦 (ゆづる) Toyosaki Yuzuru",
    "西嶋 奏 Nishijima Sou",
    "瑞木紫瑛 /葛城紫瑛 / 瑞樹紫瑛 (シエイ / / しえい) Mizuki Shiei",
    "菊池智也 Kikuchi Tomoya",
    "速水雫 (しずく) Hayami Shizuku",
    "五十嵐駿 (トシ) Igarashi Toshi",
  ].sort());

  // PDR 不再按同数字推断 KPAN；只尝试 PDR 的补零/去零/连字符写法。
  for (const variant of ["PDR019", "PDR19", "PDR-019", "PDR-19"]) {
    assert.ok(calls.includes(`https://md.gvdb.org/?s=${variant}`), `应尝试查询变体 ${variant}`);
  }
  assert.equal(calls.filter((url) => url.includes("?s=")).length, 4);
  assert.equal(calls.filter((url) => /\/\d+\/$/.test(url)).length, 5); // 5 个摘要不完整的演员页

  const again = await provider.search("KPAN19", { limit: 3 });
  assert.equal(again.length, 1);
  assert.equal(again[0].code, "KPAN019");
  assert.deepEqual(again[0].raw.codes, ["KPAN019", "PDR19"]);
});

test("演员名搜索：只取名字命中的演员卡，忽略 Top10 等非演员帖", async () => {
  const { provider, calls } = newProvider();
  const works = await provider.search("城志郎");
  assert.equal(works.length, 8); // 默认 limit=8；该演员页共 10 部
  assert.deepEqual(works.slice(0, 3).map((work) => work.code), ["COCODV546", "COCODV744", "COCODV558"]);
  assert.equal(works[0].title, "べっちょりムレムレ汗だくサウナ痴漢 vol.4");
  for (const work of works) {
    assert.deepEqual(work.actors, [{ name: "城志郎 Joshiro" }], "不得混入其他演员");
    assert.equal(work.coverUrl, "");
    assert.match(work.sourceUrl, /^https:\/\/md\.gvdb\.org\/\?s=/);
  }
  assert.equal(calls.filter((url) => url.includes("?s=")).length, 1);
  assert.equal(calls.filter((url) => url.endsWith("/150702/")).length, 1);

  const limited = await provider.search("城志郎", { limit: 2 });
  assert.equal(limited.length, 2);
  assert.equal(calls.filter((url) => url.includes("?s=")).length, 1, "搜索页与演员页均命中缓存");

  const romanized = await provider.search("Joshiro");
  assert.equal(calls.filter((url) => url.includes("?s=")).length, 2);
  assert.equal(romanized.length, 8);
  assert.equal(romanized[0].code, "COCODV546");

  const none = await provider.search("zzzzqqqxxx");
  assert.deepEqual(none, []);
});

test("作品标题搜索：GVDB ?s= 命中演员卡里的作品条目时只收录匹配作品", async () => {
  const searchHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<article id="post-1">
  <div class="search-entry-inner clr">
    <div class="search-entry-content clr">
      <h2 class="search-entry-title entry-title"><a href="https://md.gvdb.org/1/">テスト Actor</a></h2>
      <div class="search-entry-summary clr">
        <p> Name: テスト Actor<br />Works:<br />[ KO-VIDEO ]<br />[KDE057][DEP61] 猥褻カメラ011 (2012.08)<br />[KG532] DGS -男子学園スポーツ特待生- (2027.01)</p>
      </div>
    </div>
  </div>
</article>
</body></html>`;
  const actorHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<article id="post-1"><div class="entry-content clr">
<p>Name: テスト Actor<br />Works:<br />[ KO-VIDEO ]</p>
<ul>
<li>[KDE057][DEP61] 猥褻カメラ011 (2012.08)</li>
<li>[KG532] DGS -男子学園スポーツ特待生- (2027.01)</li>
</ul>
</div></article></body></html>`;
  const calls = [];
  const fetchImpl = async (url) => {
    const href = String(url);
    calls.push(href);
    const body = href.includes("?s=") ? searchHtml : actorHtml;
    return { ok: true, status: 200, statusText: "OK", text: async () => body };
  };
  const provider = createProvider({ fetchImpl, delayMs: 0 });
  const works = await provider.search("猥褻カメラ", { limit: 8 });
  assert.equal(works.length, 1);
  assert.equal(works[0].code, "KDE057");
  assert.equal(works[0].title, "猥褻カメラ011");
  assert.deepEqual(works[0].raw.codes, ["KDE057", "DEP61"]);
  assert.deepEqual(works[0].actors, [{ name: "テスト Actor" }]);
  assert.ok(calls.some((url) => url.includes("?s=")));
  assert.ok(calls.some((url) => url.endsWith("/1/")));
});

test("fetchDetail：gvdb:<番号>、搜索 URL 与对象引用都返回同一作品", async () => {
  const { provider, calls } = newProvider();
  const byExternalId = await provider.fetchDetail("gvdb:COCODV546");
  assert.equal(byExternalId.externalId, "gvdb:COCODV546");
  assert.equal(byExternalId.title, "べっちょりムレムレ汗だくサウナ痴漢 vol.4");
  assert.equal(byExternalId.actors.length, 6);

  const byAlias = await provider.fetchDetail("gvdb:KPAN019");
  assert.equal(byAlias.code, "KPAN019");
  assert.equal(byAlias.title, "赤い糸");
  assert.deepEqual(byAlias.raw.codes, ["KPAN019", "PDR19"]);

  const bySearchUrl = await provider.fetchDetail("https://md.gvdb.org/?s=KG532");
  assert.equal(bySearchUrl.code, "KG532");
  assert.equal(bySearchUrl.title, "DGS -男子学園スポーツ特待生-");

  const byObject = await provider.fetchDetail({ externalId: "gvdb:KG532" });
  assert.equal(byObject.code, "KG532");

  const byGvdbOrg = await provider.fetchDetail("https://gvdb.org/?s=COAT1906");
  assert.equal(byGvdbOrg.code, "COCODV546");
  assert.ok(byGvdbOrg.raw.codes.includes("COAT1906"));

  // 重复引用走缓存：搜索页与演员页不应重复请求。
  const before = calls.length;
  await provider.fetchDetail("gvdb:KG532");
  assert.equal(calls.length, before);
});

test("fetchDetail：演员页多作品时给出明确错误，单作品/未知页面分别处理", async () => {
  const { provider } = newProvider();

  await assert.rejects(
    () => provider.fetchDetail("https://md.gvdb.org/150702/"),
    (err) => {
      assert.ok(err instanceof GvdbError);
      assert.match(err.message, /演员页「城志郎 Joshiro」包含 10 部作品/);
      assert.match(err.message, /gvdb:<番号>/);
      return true;
    },
  );

  // 404 演员页：直接向调用方报告 HTTP 状态。
  await assert.rejects(
    () => provider.fetchDetail("https://md.gvdb.org/999999/"),
    (err) => err instanceof GvdbError && err.status === 404,
  );

  // 单作品演员页：用一个结构真实的最小演员页验证可以确定唯一作品。
  const singleActorHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<article id="post-1"><div class="entry-content clr">
<p>Name: テスト Actor<br />Works:<br />[ KO-VIDEO ]</p>
<ul><li>[KG532] DGS -男子学園スポーツ特待生- (2027.01)</li></ul>
</div></article></body></html>`;
  const fetchImpl = async () => ({ ok: true, status: 200, statusText: "OK", text: async () => singleActorHtml });
  const single = createProvider({ fetchImpl, delayMs: 0 });
  const work = await single.fetchDetail("https://md.gvdb.org/1/");
  assert.equal(work.code, "KG532");
  assert.deepEqual(work.actors, [{ name: "テスト Actor" }]);
  assert.equal(work.raw.releaseMonth, "2027-01");

  // 单作品演员页里作品没有厂牌分组时，studio/label 保持为空。
  assert.equal(work.studio, "KO-VIDEO");
});

test("fetchDetail：非法引用与无结果给出清晰错误", async () => {
  const { provider } = newProvider();
  await assert.rejects(() => provider.fetchDetail(""), GvdbError);
  await assert.rejects(() => provider.fetchDetail("https://evil.example/?s=KG532"), /不是 GVDB 域名/);
  await assert.rejects(() => provider.fetchDetail("https://md.gvdb.org/category/coat/"), /不支持的 GVDB 页面 URL/);
  await assert.rejects(() => provider.fetchDetail("https://md.gvdb.org/"), /s 查询参数/);
  await assert.rejects(() => provider.fetchDetail("城志郎"), /无法识别的 GVDB 详情引用/);
  await assert.rejects(() => provider.fetchDetail("https://md.gvdb.org/?s=zzzzqqqxxx"), /未找到/);
  await assert.rejects(() => provider.fetchDetail("gvdb:XYZ999"), /未找到作品/);
});

test("无结果、空查询与 limit=0 不触发多余请求；HTTP 错误向上抛出", async () => {
  const { provider, calls } = newProvider();
  assert.deepEqual(await provider.search("   "), []);
  assert.deepEqual(await provider.search("KG532", { limit: 0 }), []);
  assert.equal(calls.length, 0);

  assert.deepEqual(await provider.search("zzzzqqqxxx"), []);
  assert.deepEqual(await provider.search("XYZ999"), []);
  assert.ok(calls.length >= 2);

  const failing = makeFetch({
    override: async () => ({
      ok: false,
      status: 503,
      statusText: "Service Unavailable",
      text: async () => "busy",
    }),
  });
  const broken = createProvider({ fetchImpl: failing.fetchImpl, delayMs: 0 });
  await assert.rejects(
    () => broken.search("KG532"),
    (err) => err instanceof GvdbError && err.status === 503 && /HTTP 503/.test(err.message),
  );
});

test("限速：同一实例串行请求间隔约 delayMs，缓存命中不再访问网络", async () => {
  const mock = makeFetch();
  const timestamps = [];
  const fetchImpl = async (url, init) => {
    timestamps.push(performance.now());
    return mock.fetchImpl(url, init);
  };
  const provider = createProvider({ fetchImpl, delayMs: 30, cache: new Map() });
  const works = await provider.search("KG532");
  assert.equal(works.length, 1);
  assert.equal(mock.calls.length, 4);
  assert.equal(timestamps.length, 4);
  for (let i = 1; i < timestamps.length; i += 1) {
    const gap = timestamps[i] - timestamps[i - 1];
    assert.ok(gap >= 20, `第 ${i} 次请求间隔 ${gap.toFixed(1)}ms 应接近 30ms`);
  }

  const before = mock.calls.length;
  await provider.search("KG532");
  await provider.fetchDetail("gvdb:KG532");
  assert.equal(mock.calls.length, before, "搜索页与演员页均应命中缓存");
});

test("parseActorPage 独立解析：嵌套场次不当作作品，HTML 实体被解码", () => {
  const html = `<!DOCTYPE html><html><body>
<article id="post-7"><div class="entry-content clr">
<p><img src="https://md.gvdb.org/wp-content/uploads/2025/01/7.jpg" />Name: 山田 &amp; 太郎 Taro<br />
Age: 25<br />
Works:<br />
[ KO-VIDEO ]</p>
<ul>
  <li><span style="color:#f00;">[KG532] タイトル &amp; 続き (2027.01)</span><ul><li>[KT-1] 场次 A</li></ul></li>
  <li>[KPAN019][PDR19] 赤い糸 (2015.09)</li>
</ul>
</div></article></body></html>`;
  const actor = parseActorPage(html, { actorId: "7", pageUrl: "https://md.gvdb.org/7/" });
  assert.equal(actor.name, "山田 & 太郎 Taro");
  assert.equal(actor.works.length, 2);
  assert.deepEqual(actor.works[0].codes, ["KG532"]);
  assert.equal(actor.works[0].title, "タイトル & 続き");
  assert.equal(actor.works[0].releaseMonth, "2027-01");
  assert.deepEqual(actor.works[0].headerTokens, ["KO-VIDEO"]);
  assert.deepEqual(actor.works[1].codes, ["KPAN019", "PDR19"]);
  assert.equal(actor.works[1].title, "赤い糸");
  assert.equal(actor.works[1].releaseMonth, "2015-09");
});
