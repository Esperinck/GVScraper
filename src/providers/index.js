import * as acceed from "./acceed.js";
import * as achillesmatrix from "./achilles_matrix.js";
import * as bravo from "./bravo.js";
import * as boystudio from "./boystudio.js";
import * as coat from "./coat.js";
import * as exfeed from "./exfeed.js";
import * as field1 from "./field1.js";
import * as gamesvideo from "./gamesvideo.js";
import * as gvdb from "./gvdb.js";
import * as gvwiki from "./gvwiki.js";
import * as hunk from "./hunk.js";
import * as inmu from "./inmu.js";
import * as japanpictures from "./japanpictures.js";
import * as justice from "./justice.js";
import * as kaimeikan from "./kaimeikan.js";
import * as kocompany from "./kocompany.js";
import * as kotube from "./kotube.js";
import * as koshop from "./koshop.js";
import * as ckdownload from "./ckdownload.js";
import * as mandarake from "./mandarake.js";
import * as mensrush from "./mensrush.js";
import * as nsch from "./nsch.js";
import * as onacolle from "./onacolle.js";
import * as surugaya from "./surugaya.js";
import * as str8boys from "./str8boys.js";
import * as trance from "./trance_video.js";
import * as daiichisouko from "./daiichisouko.js";

const MODULES = {
  hunk_channel: hunk,
  games_video: gamesvideo,
  acceed_official: acceed,
  achilles_matrix: achillesmatrix,
  coat_official: coat,
  japan_pictures: japanpictures,
  field1,
  bravo_works: bravo,
  exfeed,
  mensrush,
  ns_ch: nsch,
  onacolle,
  justice,
  kaimeikan,
  kocompany,
  kotube,
  ko_shop: koshop,
  ck_download: ckdownload,
  mandarake,
  surugaya,
  inmu_wiki: inmu,
  boy_studio: boystudio,
  str8boys,
  trance_video: trance,
  daiichisouko,
  gvwiki,
  gvdb,
};

export const PROVIDER_ORDER = [
  "hunk_channel",
  "games_video",
  "acceed_official",
  "achilles_matrix",
  "coat_official",
  "japan_pictures",
  "field1",
  "bravo_works",
  "exfeed",
  "mensrush",
  "ns_ch",
  "onacolle",
  "justice",
  "kaimeikan",
  "kocompany",
  "kotube",
  "ko_shop",
  "ck_download",
  "surugaya",
  "mandarake",
  "inmu_wiki",
  "boy_studio",
  "str8boys",
  "trance_video",
  "daiichisouko",
  "gvwiki",
  "gvdb",
];

// 当前全部来源都属于日本厂商；后续欧美等分组只需加入此表并给来源设置 group。
export const PROVIDER_GROUPS = [
  { id: "japan", name: "日本厂商" },
];

const PROVIDER_GROUP_BY_ID = Object.fromEntries(PROVIDER_ORDER.map((id) => [id, "japan"]));

const PROVIDER_LOGO_FILES = Object.freeze({
  hunk_channel: "hunk_channel.png",
  games_video: "games_video.png",
  acceed_official: "acceed_official.png",
  achilles_matrix: "achilles_matrix.png",
  coat_official: "coat_official.png",
  japan_pictures: "japan_pictures.png",
  field1: "field1.png",
  bravo_works: "bravo_works.png",
  exfeed: "exfeed.png",
  mensrush: "mensrush.png",
  ns_ch: "ns_ch.png",
  onacolle: "onacolle.png",
  justice: "justice.png",
  kaimeikan: "kaimeikan.png",
  kocompany: "kocompany.png",
  kotube: "kotube.png",
  ko_shop: "ko_shop.png",
  ck_download: "ck_download.png",
  surugaya: "surugaya.png",
  mandarake: "mandarake.png",
  inmu_wiki: "inmu_wiki.png",
  boy_studio: "boy_studio.png",
  str8boys: "str8boys.png",
  trance_video: "trance_video.png",
  daiichisouko: "daiichisouko.png",
  gvwiki: "gvwiki.png",
  gvdb: "gvdb.png",
});

export function listProviderGroups() {
  return PROVIDER_GROUPS.map((group) => ({ ...group }));
}

export function isKnownProviderGroup(id) {
  return PROVIDER_GROUPS.some((group) => group.id === id);
}

export function providerGroupId(info) {
  const id = typeof info === "string" ? info : info?.id;
  return (typeof info === "object" && info?.group) || PROVIDER_GROUP_BY_ID[id] || "other";
}

export function providerEnabledBySettings(info, settings) {
  const id = typeof info === "string" ? info : info?.id;
  if (!id) return false;
  const group = providerGroupId(info);
  return (
    settings?.providers?.[id]?.enabled !== false &&
    settings?.providerGroups?.[group]?.enabled !== false
  );
}

export function listProviderInfo() {
  return PROVIDER_ORDER.map((id) => {
    const info = MODULES[id].info;
    const group = providerGroupId(info);
    const groupInfo = PROVIDER_GROUPS.find((item) => item.id === group);
    return {
      id: info.id,
      name: info.name,
      homepage: info.homepage,
      description: info.description,
      mode: info.mode || "按需查询",
      hosts: info.hosts || [],
      kind: info.kind || "database",
      codePrefixes: info.codePrefixes || [],
      titleKeywords: info.titleKeywords || [],
      logo: PROVIDER_LOGO_FILES[id] ? `/provider-logos/${PROVIDER_LOGO_FILES[id]}` : "",
      group,
      groupName: groupInfo?.name || "其他厂商",
    };
  });
}

export function createProviderById(id, options = {}) {
  const mod = MODULES[id];
  if (!mod) throw new Error(`未知数据来源：${id}`);
  return mod.createProvider(options);
}

export function isKnownProvider(id) {
  return Boolean(MODULES[id]);
}

export function allProviderHosts() {
  const hosts = [];
  for (const id of PROVIDER_ORDER) {
    for (const host of MODULES[id].info.hosts || []) hosts.push(String(host).toLowerCase());
  }
  return hosts;
}

export function allProviderImageHosts() {
  const hosts = new Set(allProviderHosts());
  for (const id of PROVIDER_ORDER) {
    for (const host of MODULES[id].info.imageHosts || []) hosts.add(String(host).toLowerCase());
  }
  return [...hosts];
}
