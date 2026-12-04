import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";

const jiti = createJiti(import.meta.url, { alias: { "@": fileURLToPath(new URL("../../../", import.meta.url)) } });
const { POST } = await jiti.import("./route.ts");
const { GET, PUT } = await jiti.import("./settings/route.ts");
function request(method, body, headers = {}) {
  return new Request("http://localhost/api/prompt-optimize", {
    method,
    headers: { host: "localhost", "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body }),
  });
}

test("optimization route rejects invalid requests before loading credentials or runtime", async () => {
  for (const [body, headers, status] of [
    ["{}", { "sec-fetch-site": "cross-site" }, 403],
    ["{}", { "content-type": "text/plain" }, 415],
    ["{invalid", {}, 400],
    ["null", {}, 400],
    [JSON.stringify({ text: "draft", model: {} }), {}, 400],
    [JSON.stringify({ text: "x".repeat(32_001), model: { provider: "example", modelId: "sample" } }), {}, 413],
  ]) {
    const response = await POST(request("POST", body, headers));
    assert.equal(response.status, status);
    const json = await response.json();
    assert.equal(typeof json.error, "string");
    assert.equal(json.text, undefined);
  }
});

test("settings routes reject cross-site access and invalid PUT bodies without saving", async () => {
  assert.equal((await GET(request("GET", undefined, { "sec-fetch-site": "cross-site" }))).status, 403);
  for (const body of ["invalid", "null", "{}", JSON.stringify({ instruction: "  ", model: null }), JSON.stringify({ instruction: "valid" })]) {
    const response = await PUT(request("PUT", body));
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).error, "string");
  }
});

test("optimization route reports cancellation rather than successful empty output", async () => {
  const controller = new AbortController();
  controller.abort();
  const req = new Request(request("POST", "{}"), { signal: controller.signal });
  const response = await POST(req);
  assert.equal(response.status, 499);
  assert.equal((await response.json()).text, undefined);
});

test("settings PUT reports cancellation without attempting to save", async () => {
  const controller = new AbortController();
  controller.abort();
  const req = new Request(request("PUT", JSON.stringify({ instruction: "Improve the draft only.", model: null })), {
    signal: controller.signal,
  });
  assert.equal((await PUT(req)).status, 499);
});
