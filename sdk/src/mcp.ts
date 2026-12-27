#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { CoinStatsClient } from './coinstats.js';
import { SentinelMcpServer, type SentinelMcpServerOptions } from './mcp-core.js';

export * from './mcp-core.js';

export function attachMcpStdio(
  server: SentinelMcpServer,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): void {
  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    void server.handleRawJson(trimmed).then((response) => {
      if (response !== null) {
        output.write(`${JSON.stringify(response)}\n`);
      }
    });
  });
}

export function startMcpStdioFromEnv(): SentinelMcpServer {
  const apiKey = process.env.COINSTATS_API_KEY;
  const offline = !apiKey;
  const budgetRaw = process.env.SENTINEL_MCP_BUDGET;
  const initialBudget = budgetRaw ? Number(budgetRaw) : 100;

  const options: SentinelMcpServerOptions = {
    initialBudget: Number.isSafeInteger(initialBudget) && initialBudget >= 0 ? initialBudget : 100,
    coinStatsClient: apiKey ? new CoinStatsClient({ apiKey, offline: false }) : new CoinStatsClient({ offline: true }),
  };

  const server = new SentinelMcpServer(options);
  if (!offline && apiKey) {
    // API key stays strictly in memory for outgoing X-API-KEY requests only.
  }
  attachMcpStdio(server);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startMcpStdioFromEnv();
}
