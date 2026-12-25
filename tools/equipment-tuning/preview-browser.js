"use strict";

// Browser-only fixtures. Each case starts with a new view and automatic preview.
// Never drive a live workbench or publish any of this as Runtime evidence.
const assert = require("node:assert/strict");
const cases = ["mark", "slider", "tier", "rapid", "late-tooltip", "hover-after", "tier-aba"];

async function collect(browser, harnessUrl, viewport) {
  const samples = [];
  for (const kind of cases) {
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.goto(harnessUrl + "?origin-regression");
      await page.waitForFunction(() => window.__originReady || window.__qaError);
      await page.evaluate(() => {
        if (window.__qaError) throw new Error(window.__qaError);
        window.__inputs = [];
        const slider = document.querySelector(".equipment-tuning-level-slider");
        for (const type of ["input", "change"]) {
          slider.addEventListener(type, e => window.__inputs.push([type, e.isTrusted, e.target.value]));
        }
      });
      if (kind === "tier-aba") {
        await page.locator(".equipment-tuning-tab").nth(2).click();
        for (const index of [0, 1, 0]) {
          const key = "tier.test." + index;
          const candidate = page.locator('.equipment-tuning-candidate.available[data-candidate-key="' + key + '"]');
          await candidate.hover();
          await page.waitForFunction(() => !window.__tuningView.debugState().mux.pendingCount);
          await candidate.click();
          await page.waitForFunction(expected => {
            const state = window.__tuningView.debugState();
            const last = window.__sent.filter(x => x.event === "preview_adopted").at(-1);
            return state.hasPreview && !state.mux.pendingCount && last?.candidateKey === expected;
          }, key);
        }
        assert.equal(await page.evaluate(() => window.__sent.filter(x => x.cmd === "commit").length), 0);
        await page.locator(".equipment-tuning-commit").click();
        await page.waitForFunction(() => window.__sent.some(x => x.event === "inventory_refresh_settled"));
      } else if (kind === "mark") {
        await page.locator('[data-enhance-level="8"]').click();
      } else if (kind === "slider") {
        const slider = page.locator(".equipment-tuning-level-slider");
        await slider.scrollIntoViewIfNeeded();
        const box = await slider.boundingBox();
        await slider.click({ position: { x: Math.floor(box.width * .68), y: Math.floor(box.height / 2) } });
      } else if (kind === "rapid") {
        // Both button handlers must run in the same debounce interval even on slow CI.
        await page.evaluate(() => {
          document.querySelector('[data-enhance-level="7"]').click();
          document.querySelector('[data-enhance-level="8"]').click();
        });
      } else {
        await page.locator(".equipment-tuning-tab").nth(2).click();
        const tier = page.locator(".equipment-tuning-candidate.available").first();
        if (kind === "hover-after") {
          await tier.press("Enter");
          await page.waitForFunction(() => window.__tuningView.debugState().hasPreview);
          await tier.hover();
        } else {
          if (kind === "late-tooltip") await page.evaluate(() => { window.__holdTooltipOnce = true; });
          await tier.hover();
          await page.waitForFunction(() => window.__heldTooltip || window.PanelTooltip.lastHtml);
          await tier.click();
          if (kind === "late-tooltip") {
            await page.waitForFunction(() => window.__tuningView.debugState().hasPreview && window.__heldTooltip);
            await page.evaluate(() => {
              const held = window.__heldTooltip;
              window.__heldTooltip = null;
              window.respond(held);
            });
          }
        }
      }
      if (kind !== "tier-aba") await page.waitForFunction(() => {
        const state = window.__tuningView.debugState();
        return state.hasPreview && !state.mux.pendingCount &&
          window.__sent.slice(window.__originReady).some(x => x.cmd === "preview");
      });
      const sample = await page.evaluate(() => ({
        cut: window.__originReady, inputs: window.__inputs, records: window.__sent,
      }));
      assert.deepEqual(errors, [], kind);
      const manual = sample.records.slice(sample.cut);
      const requests = manual.filter(x => x.cmd === "preview");
      const expected = kind === "tier-aba" ? 3 : 1;
      assert.equal(requests.length, expected, kind);
      assert.equal(manual.filter(x => x.event === "preview_adopted").length, expected, kind);
      if (kind === "tier-aba") {
        assert.deepEqual(requests.map(x => x.payload.candidateKey), ["tier.test.0", "tier.test.1", "tier.test.0"]);
        assert.equal(new Set(requests.map(x => x.callId)).size, 3);
        const writes = manual.filter(x => x.cmd === "commit");
        assert.equal(writes.length, 1);
        assert.equal(writes[0].payload.expectedTuningToken, "token.install_tier." + requests.at(-1).callId);
      } else if (["mark", "slider", "rapid"].includes(kind)) {
        assert.equal(requests[0].payload.targetLevel, 8, kind);
        if (kind === "slider") assert.deepEqual(sample.inputs, [["input", true, "8"], ["change", true, "8"]]);
      } else {
        assert.equal(requests[0].payload.operation, "install_tier", kind);
        const tooltip = manual.findIndex(x => x.cmd === "tooltip");
        const adopted = manual.findIndex(x => x.event === "preview_adopted");
        assert.ok(tooltip >= 0 && (tooltip > adopted) === (kind === "hover-after"), kind);
      }
      samples.push({ kind, ...sample });
    } finally {
      await page.close();
    }
  }
  return samples;
}

module.exports = { collect, cases };
