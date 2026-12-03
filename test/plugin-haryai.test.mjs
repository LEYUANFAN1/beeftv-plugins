import assert from "node:assert/strict";
import test from "node:test";
import { activate } from "../plugins/beeftv-plugin-haryai/client/index.js";
import { BASE_URL, profileOf } from "../plugins/beeftv-plugin-haryai/client/profiles.js";
import { SNAPSHOT } from "../plugins/beeftv-plugin-haryai/client/models.snapshot.js";

function settingsHarness(channels) {
  const states = [];
  let cursor = 0;
  let Settings;
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
    return [states[index], (value) => { states[index] = value; }];
  };
  activate({
    channels,
    React: {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState,
      useMemo: (create) => useState(create)[0],
    },
    contribute: (_slot, entry) => { Settings = entry.render; },
  });
  const render = () => {
    cursor = 0;
    return Settings();
  };
  return {
    async sync(key) {
      if (key !== undefined) render().children.find((item) => item?.type === "input").props.onChange({ target: { value: key } });
      await render().children.find((item) => item?.type === "button").props.onClick();
    },
    text: () => render().children.flatMap((item) => item?.children || []).join(" "),
  };
}

test("a failed model-list authentication leaves the channel unsaved", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const fetchCatalog = t.mock.fn(async () => {
    throw Object.assign(new Error("upstream rejected key"), { status: 502, reason: "catalog_auth_failed" });
  });
  const upsert = t.mock.fn();
  const settings = settingsHarness({ list: () => [], fetchCatalog, upsert });
  await settings.sync("rejected-key");
  assert.equal(fetchCatalog.mock.callCount(), 1);
  assert.equal(upsert.mock.callCount(), 0);
  assert.match(settings.text(), /API Key.*无效/);
});

test("a saved key can sync again in the same settings panel", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  let channel;
  const fetchCatalog = t.mock.fn(async (params) => {
    assert.deepEqual(params, { baseUrl: BASE_URL, apiKey: "valid-key", apiFormat: "openai" });
    return { models: ["doubao-seedance-2-5-260628"] };
  });
  const writes = [];
  const settings = settingsHarness({
    list: () => channel ? [channel] : [],
    fetchCatalog,
    upsert: async (value) => {
      writes.push(value);
      channel = { ...value, apiKey: "", hasApiKey: true };
      return channel;
    },
  });
  await settings.sync("valid-key");
  assert.deepEqual(writes[0]?.models, ["doubao-seedance-2-5-260628"]);
  assert.match(settings.text(), /已同步 1 个模型/);
  await settings.sync();
  assert.equal(fetchCatalog.mock.callCount(), 1);
  assert.equal(writes.length, 2);
  assert.equal(Object.hasOwn(writes[1], "apiKey"), false);
  assert.deepEqual(writes[1].models, writes[0].models);
});

test("sync drops old Seedance aliases and unapproved catalog entries while keeping manual models", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const manual = { model: "my-alias", capability: "text" };
  const upsert = t.mock.fn(async (channel) => ({ ...channel, apiKey: "", hasApiKey: true }));
  const settings = settingsHarness({
    list: () => [{ id: "haryai", hasApiKey: true, models: ["dreamina-seedance-2-5-260628-unlock", "dreamina-seedance-2-5-260628", manual.model], modelProfiles: [manual] }],
    fetchCatalog: async () => ({ models: ["doubao-seedance-2-5-260628"] }),
    upsert,
  });
  await settings.sync("rotated-key");
  const [channel] = upsert.mock.calls[0].arguments;
  assert.deepEqual(channel.models, ["doubao-seedance-2-5-260628", manual.model]);
  assert.deepEqual(channel.modelProfiles.at(-1), manual);
});

test("Nano Banana requests declare no native mask and one image per request", () => {
  for (const model of SNAPSHOT.filter((item) => item.id.startsWith("gemini-"))) {
    const image = profileOf(model).capabilityConfig.image;
    assert.equal(image.references.maskSupported, false);
    assert.equal(image.maxOutputs, 1);
    assert.equal(image.responseFormat.value, "url");
  }
});
