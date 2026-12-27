import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";

test("旧版 settings 中的已下线来源不会阻止保存", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gvscraper-legacy-settings-"));
  const app = createApp({ dataDir: path.join(tmp, "data") });
  try {
    app.service.store.setSetting("settings", {
      providers: {
        comma_official: { enabled: false },
        gvwiki: { enabled: true },
      },
      requestDelayMs: 900,
    });
    const before = app.service.getSettingsPayload();
    assert.equal(before.settings.providers.comma_official, undefined);
    assert.equal(before.providers.find((provider) => provider.id === "gvwiki").enabled, true);

    const after = app.service.updateSettings({
      providers: {
        comma_official: { enabled: false },
        gvwiki: { enabled: false },
      },
    });
    assert.equal(after.settings.providers.comma_official, undefined);
    assert.equal(after.providers.find((provider) => provider.id === "gvwiki").enabled, false);
  } finally {
    app.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});
