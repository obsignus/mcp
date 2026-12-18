#!/usr/bin/env node
import { main, version } from '../src/index.js';

const HELP = `obsignus-mcp ${version}
MCP server of the Obsignus API. An MCP client starts it and talks to it over stdio:

  {
    "mcpServers": {
      "obsignus": {
        "command": "npx",
        "args": ["-y", "@obsignus/mcp"],
        "env": { "OBSIGNUS_API_KEY": "obs_live_YOUR_KEY" }
      }
    }
  }

Documentation: https://github.com/obsignus/mcp
`;

const argument = process.argv[2];
if (argument === '--version' || argument === '-v') {
  process.stdout.write(`${version}\n`);
} else if (argument === '--help' || argument === '-h') {
  process.stdout.write(HELP);
} else {
  await main();
}
