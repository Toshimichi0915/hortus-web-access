// The adapter's pure parts, from source: pi -> hortus mappings, shortcuts, ANSI parsing and the model registry.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Type } from "typebox";
import { matchesShortcut, parseKeyId } from "../src/keys.ts";
import { buildRegistry, ENTRY, effortOf, piProviderOf, toHortusMessages } from "../src/models.ts";
import { parseAnsi } from "../src/render/ansi.ts";
import { deliverOf, flatten, PiHost, validateArguments } from "../src/pi-shim.ts";

test("sendMessage delivery maps to hortus send modes", () => {
  assert.equal(deliverOf(undefined), "context");
  assert.equal(deliverOf({ triggerTurn: false, deliverAs: "followUp" }), "context");
  assert.equal(deliverOf({ triggerTurn: true }), "steer");
  assert.equal(deliverOf({ triggerTurn: true, deliverAs: "steer" }), "steer");
  assert.equal(deliverOf({ triggerTurn: true, deliverAs: "followUp" }), "after");
  assert.equal(deliverOf({ triggerTurn: true, deliverAs: "nextTurn" }), "context");
});

test("pi content parts flatten to text and images", () => {
  assert.deepEqual(flatten("plain"), { text: "plain", images: [] });
  assert.deepEqual(
    flatten([
      { type: "text", text: "a" },
      { type: "image", data: "AAAA", mimeType: "image/jpeg" },
      { type: "text", text: "b" },
    ]),
    { text: "a\nb", images: [{ type: "image", mediaType: "image/jpeg", data: "AAAA" }] },
  );
});

test("pi.sendMessage goes through the acting ctx's send with meta", async () => {
  const host = new PiHost();
  const sent = [];
  host.hostCtx = {
    plugin: "web-access",
    send: async (msg, opts) => void sent.push({ msg, opts }),
  };
  host.api.sendMessage(
    { customType: "web-search-error", content: [{ type: "text", text: "boom" }], display: true, details: { a: 1 } },
    { triggerTurn: false },
  );
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, [
    {
      msg: {
        content: "boom",
        meta: { plugin: "web-access", type: "web-search-error", details: { a: 1 }, display: true },
      },
      opts: { deliver: "context" },
    },
  ]);
});

test("pi.on returns an unsubscribe; emit runs handlers in order", async () => {
  const host = new PiHost();
  const seen = [];
  const off = host.api.on("x", (e) => void seen.push(`a${e}`));
  host.api.on("x", (e) => void seen.push(`b${e}`));
  await host.emit("x", 1, { hortus: {} });
  off();
  await host.emit("x", 2, { hortus: {} });
  assert.deepEqual(seen, ["a1", "b1", "b2"]);
});

test("active tools: only this plugin's, all by default", () => {
  const host = new PiHost();
  for (const name of ["web_search", "web_enable"]) host.api.registerTool({ name, description: "", parameters: {} });
  assert.deepEqual(host.api.getActiveTools(), ["web_search", "web_enable"]);
  host.api.setActiveTools(["read", "web_enable"]);
  assert.deepEqual(host.api.getActiveTools(), ["web_enable"]);
  assert.equal(host.isActive("web_search"), false);
});

test("argument validation drops optional nulls, converts, and reports errors", () => {
  const def = {
    name: "t",
    parameters: Type.Object({ id: Type.String(), n: Type.Optional(Type.Integer({ minimum: 1 })) }),
  };
  assert.deepEqual(validateArguments(def, { id: "x", n: "3" }), { id: "x", n: 3 });
  assert.deepEqual(validateArguments(def, { id: "x", n: null }), { id: "x" });
  assert.throws(() => validateArguments(def, { n: 0 }), /Validation failed for tool "t"/);
});

test("shortcuts: pi key ids against Ink keys", () => {
  const curate = parseKeyId("ctrl+shift+s");
  assert.deepEqual(curate, { ctrl: true, shift: true, alt: false, key: "s" });
  assert.equal(matchesShortcut(curate, "s", { ctrl: true, shift: true }), true);
  // legacy terminals send Ctrl+Shift+S as Ctrl+S
  assert.equal(matchesShortcut(curate, "s", { ctrl: true }), true);
  assert.equal(matchesShortcut(curate, "s", { ctrl: true }, true), false);
  assert.equal(matchesShortcut(curate, "s", {}), false);
  assert.equal(matchesShortcut(curate, "w", { ctrl: true, shift: true }), false);
  assert.equal(matchesShortcut(parseKeyId("alt+w"), "w", { meta: true }), true);
});

test("ANSI lines parse into styled spans", () => {
  assert.deepEqual(parseAnsi("\x1b[38;2;255;0;16m\x1b[1mhi\x1b[22m there\x1b[39m!"), [
    { text: "hi", color: "#ff0010", bold: true },
    { text: " there", color: "#ff0010" },
    { text: "!" },
  ]);
  assert.deepEqual(parseAnsi("\x1b[41mx\x1b[0my"), [{ text: "x", backgroundColor: "red" }, { text: "y" }]);
  assert.deepEqual(parseAnsi(""), []);
});

test("models: pi provider names, efforts and messages", () => {
  assert.equal(piProviderOf("openai", "openai-responses"), "openai");
  assert.equal(piProviderOf("work", "openai-responses"), "openai");
  assert.equal(piProviderOf("router", "openai", "https://openrouter.ai/api/v1"), "openrouter");
  assert.equal(piProviderOf("grok", "openai", "https://api.x.ai/v1"), "xai");
  assert.equal(piProviderOf("chatgpt", "openai-responses", "https://chatgpt.com/backend-api/codex"), "openai-codex");
  assert.equal(piProviderOf("k", "kimi"), "kimi-coding");
  assert.equal(piProviderOf("mine", "custom"), "mine");
  assert.equal(effortOf("minimal"), "low");
  assert.equal(effortOf("high"), "high");
  assert.equal(effortOf(undefined), undefined);
  assert.deepEqual(
    toHortusMessages([
      {
        role: "user",
        content: [
          { type: "text", text: "q" },
          { type: "image", data: "AA", mimeType: "image/png" },
        ],
      },
    ]),
    [{ role: "user", content: "q", images: [{ type: "image", mediaType: "image/png", data: "AA" }] }],
  );
});

test("model registry: models from listModels and secrets, calls through ctx.complete", async (t) => {
  const { tempHome } = await import("@hortus/core/testing");
  t.after(
    await tempHome({
      secrets: {
        scripted: { type: "scripted", apiKey: "k1" },
        openai: { type: "openai-responses", apiKey: "sk-test" },
        kimi: { type: "kimi", apiKey: "kimi-key" },
      },
    }),
  );
  const calls = [];
  const ctx = {
    state: {},
    secrets: {
      get: async (name) =>
        ({ scripted: { apiKey: "k1" }, openai: { apiKey: "sk-test" }, kimi: { apiKey: "kimi-key" } })[name],
    },
    listModels: async () => [
      { provider: "openai", id: "gpt-5-mini" },
      { provider: "scripted", id: "scripted" },
    ],
    resolve: async () => ({ provider: "scripted", type: "scripted", model: "scripted", info: {} }),
    complete: async (req) => {
      calls.push(req);
      return { role: "assistant", text: "answer", toolCalls: [], usage: { input: 3, output: 2, cacheRead: 0 } };
    },
  };
  const { registry, model } = await buildRegistry(ctx);
  assert.equal(model.provider, "scripted");
  assert.equal(model.id, "scripted");
  const openai = registry.getAll().filter((m) => m.provider === "openai");
  assert.deepEqual(
    openai.map((m) => [m.id, m.api, m.baseUrl]),
    [["gpt-5-mini", "openai-responses", "https://api.openai.com/v1"]],
  );
  assert.ok(registry.getAll().some((m) => m.provider === "kimi-coding" && m[ENTRY] === "kimi"));
  assert.deepEqual(await registry.getApiKeyAndHeaders(openai[0]), { ok: true, apiKey: "sk-test", headers: {} });
  const reply = await registry
    .streamSimple(
      openai[0],
      { systemPrompt: "sys", messages: [{ role: "user", content: "hi" }] },
      { maxTokens: 50, reasoning: "minimal" },
    )
    .result();
  assert.deepEqual(reply.content, [{ type: "text", text: "answer" }]);
  assert.equal(reply.usage.totalTokens, 5);
  assert.deepEqual(calls[0], {
    provider: "openai",
    model: "gpt-5-mini",
    system: "sys",
    messages: [{ role: "user", content: "hi" }],
    maxTokens: 50,
    effort: "low",
  });
  assert.equal(registry.find("openai", "gpt-6")?.id, "gpt-6");
  assert.equal(registry.find("nobody", "x"), undefined);
});

test("model registry: provider auth by pi name, thinking levels pass upstream's clamp", async (t) => {
  const { tempHome } = await import("@hortus/core/testing");
  const secrets = {
    ds: { type: "openai", apiKey: "ds-key", endpoint: "https://api.deepseek.com/v1" },
    scripted: { type: "scripted", apiKey: "k1" },
  };
  t.after(await tempHome({ secrets }));
  const ctx = {
    state: {},
    secrets: { get: async (name) => secrets[name] },
    listModels: async () => [],
    resolve: async () => ({ provider: "scripted", type: "scripted", model: "scripted", info: {} }),
    complete: async () => ({ role: "assistant", text: "", toolCalls: [], usage: {} }),
  };
  const { registry, model } = await buildRegistry(ctx);
  // the `ds` entry's endpoint makes it pi's `deepseek` provider; its endpoint goes along for upstream's origin check
  assert.deepEqual(await registry.getProviderAuth("deepseek"), {
    auth: { apiKey: "ds-key", baseUrl: "https://api.deepseek.com/v1" },
    env: {},
  });
  assert.equal(await registry.getProviderAuth("nobody"), undefined);
  // upstream's resolveThinkingLevel keeps every level for a reasoning model whose map nulls none out
  const { resolveThinkingLevel } = await import("../upstream/summary-review.ts");
  for (const level of ["off", "minimal", "low", "medium", "high", "xhigh", "max"])
    assert.equal(resolveThinkingLevel(model, level), level);
});
