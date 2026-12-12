/**
 * End-to-end test against the real HTTP server: builds nothing, starts dist/index.js,
 * connects an MCP client over Streamable HTTP, lists tools and calls each one.
 * Run `npm run build` first (npm test does it through the test script order).
 */

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const PORT = 18000 + Math.floor(Math.random() * 1000);
let child: ChildProcess;
let client: Client;

async function waitForHealth(url: string, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not become healthy at ${url}`);
}

before(async () => {
  child = spawn(process.execPath, ["dist/index.js"], {
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr?.on("data", (d) => process.stderr.write(`[server] ${d}`));
  await waitForHealth(`http://127.0.0.1:${PORT}/health`);

  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`));
  client = new Client({ name: "korea-bizkit-e2e", version: "1.0.0" });
  await client.connect(transport);
});

after(async () => {
  await client?.close();
  child?.kill("SIGTERM");
});

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  const first = content.find((c) => c.type === "text");
  return first?.text ?? "";
}

test("health endpoint answers", async () => {
  const res = await fetch(`http://127.0.0.1:${PORT}/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, "ok");
});

test("server advertises the four paid tools", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "business_days",
    "calc_withholding_tax",
    "reverse_withholding_tax",
    "validate_business_number",
  ]);
  for (const tool of tools) {
    assert.ok(tool.description && tool.description.length > 20, `${tool.name} needs a description`);
    assert.ok(tool.inputSchema, `${tool.name} needs an input schema`);
  }
});

test("validate_business_number over MCP", async () => {
  const result = await client.callTool({
    name: "validate_business_number",
    arguments: { businessNumber: "123-45-67891" },
  });
  const payload = JSON.parse(textOf(result));
  assert.equal(payload.valid, true);
  assert.equal(payload.formatted, "123-45-67891");
});

test("calc_withholding_tax over MCP", async () => {
  const result = await client.callTool({
    name: "calc_withholding_tax",
    arguments: { amount: 1_100_000, incomeType: "business", amountIncludesVat: true },
  });
  const payload = JSON.parse(textOf(result));
  assert.equal(payload.supply_value, 1_000_000);
  assert.equal(payload.total_withheld, 33_000);
  assert.equal(payload.net_payment, 1_067_000);
});

test("reverse_withholding_tax over MCP", async () => {
  const result = await client.callTool({
    name: "reverse_withholding_tax",
    arguments: { netAmount: 967_000, incomeType: "business" },
  });
  const payload = JSON.parse(textOf(result));
  assert.equal(payload.exact_match, true);
  assert.equal(payload.amount_including_vat, 1_000_000);
});

test("business_days over MCP", async () => {
  const result = await client.callTool({
    name: "business_days",
    arguments: { operation: "add", startDate: "2026-12-24", businessDays: 5 },
  });
  const payload = JSON.parse(textOf(result));
  assert.equal(payload.result, "2027-01-04");
});

test("bad input returns a tool error, not a crash", async () => {
  const result = await client.callTool({
    name: "business_days",
    arguments: { operation: "count", startDate: "2026-12-01" },
  });
  assert.equal((result as { isError?: boolean }).isError, true);
  assert.match(textOf(result), /toDate/);
});
