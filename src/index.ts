/**
 * HTTP entry point for MCPize.
 *
 * MCPize runs `startCommand.type: http` (Streamable HTTP) and health-checks the service,
 * so this server exposes:
 *   POST /mcp     Streamable HTTP MCP endpoint (stateless)
 *   GET  /health  liveness for the platform
 *   GET  /        small service card (tools + prices advertised in mcpize.yaml)
 */

import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "0.0.0.0";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "512kb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok", server: SERVER_NAME, version: SERVER_VERSION, uptime_s: Math.round(process.uptime()) });
});

app.get("/", (_req, res) => {
  res.json({
    server: SERVER_NAME,
    name: "Korea BizKit",
    version: SERVER_VERSION,
    transport: "streamable-http",
    endpoint: "/mcp",
    publisher: "Make A Rich",
    tools: [
      ["validate_business_number", "Korean 사업자등록번호 format + checksum"],
      ["calc_withholding_tax", "Korean withholding tax (3.3% / 8.8% / 15.4% / daily worker) with VAT"],
      ["reverse_withholding_tax", "Net → gross reverse withholding"],
      ["business_days", "Business-day math with Korean public holidays 2023-2027"],
    ],
  });
});

app.post("/mcp", async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless: one server + transport per request
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request failed", error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

const methodNotAllowed = (_req: express.Request, res: express.Response) => {
  res.status(405).set("Allow", "POST").json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. Use POST /mcp (Streamable HTTP, stateless)." },
    id: null,
  });
};
app.get("/mcp", methodNotAllowed);
app.delete("/mcp", methodNotAllowed);

const httpServer = app.listen(PORT, HOST, () => {
  console.log(`${SERVER_NAME} ${SERVER_VERSION} listening on http://${HOST}:${PORT}/mcp`);
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
