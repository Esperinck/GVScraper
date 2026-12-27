import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { listProviderInfo } from "../src/providers/index.js";
import { selectRoutedProviderIds } from "../src/providers/routing.js";

test("来源分组总开关：日本厂商总开关独立于各来源开关", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-provider-groups-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    const providers = listProviderInfo();
    assert.ok(providers.length > 0);
    assert.ok(providers.every((provider) => provider.group === "japan" && provider.groupName === "日本厂商"));

    const payload = app.service.updateSettings({ providerGroups: { japan: { enabled: false } } });
    assert.equal(payload.settings.providerGroups.japan.enabled, false);
    assert.equal(payload.providers.find((provider) => provider.id === "gvwiki").enabled, true, "总开关不能改写独立开关");
    assert.equal(payload.groups.find((group) => group.id === "japan").enabled, false);
    const settings = app.service.getSettings();
    assert.deepEqual(
      selectRoutedProviderIds({
        providers,
        settings,
        parsed: { code: "GV-OAV1025", title: "" },
      }),
      [],
    );

    const next = app.service.updateSettings({ providers: { gvwiki: { enabled: false } } });
    assert.equal(next.settings.providerGroups.japan.enabled, false);
    assert.equal(next.providers.find((provider) => provider.id === "gvwiki").enabled, false);
    const enabledRoutes = selectRoutedProviderIds({
      providers,
      settings: app.service.getSettings(),
      parsed: { code: "GV-OAV1025", title: "" },
    });
    assert.deepEqual(enabledRoutes, []);

    app.service.updateSettings({ providerGroups: { japan: { enabled: true } } });
    const restored = selectRoutedProviderIds({
      providers,
      settings: app.service.getSettings(),
      parsed: { code: "GV-OAV1025", title: "" },
    });
    assert.ok(restored.includes("hunk_channel"));
    assert.ok(!restored.includes("gvwiki"), "独立关闭的来源不能因总开关恢复而重新启用");
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
