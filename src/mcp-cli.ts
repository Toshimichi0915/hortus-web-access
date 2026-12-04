#!/usr/bin/env node
// The standalone MCP server (upstream's `mcp-cli.ts`), reading the same `web-search.json` as the hortus plugin.
import "./config.ts";
import "../upstream/mcp-cli.ts";
