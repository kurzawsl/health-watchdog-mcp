# health-watchdog-mcp

An MCP server that monitors system health by shelling out to standard Unix tools (`ps`, `df`, `pgrep`, `docker`, `curl`) and exposing the results as structured tools. Useful for giving Claude Code real-time visibility into CPU, memory, disk, process counts, Docker containers, and network reachability.

## Installation

```bash
git clone https://github.com/kurzawsl/health-watchdog-mcp.git
cd health-watchdog-mcp
npm install
```

## Usage

Register the server in your Claude Code MCP config (`~/.claude.json`):

```json
{
  "mcpServers": {
    "health-watchdog-mcp": {
      "command": "node",
      "args": ["/path/to/health-watchdog-mcp/index.mjs"],
      "env": {}
    }
  }
}
```

## Tools

| Tool | Description |
|------|-------------|
| `health_check_all` | Run a comprehensive health check across all systems; optionally auto-fix issues |
| `check_system_resources` | Report CPU, memory, and disk usage percentages |
| `check_mcp_servers` | List MCP servers found in `~/.claude/mcp-servers/` and whether they look valid |
| `check_chrome_processes` | Count Chrome/Chromium processes; optionally kill excess ones |
| `check_node_processes` | Count Node.js processes and identify running MCP servers |
| `check_docker` | List Docker containers and their status |
| `check_network` | Check HTTP reachability and latency for a list of URLs |
| `kill_process` | Kill a process by PID or name pattern |
| `cleanup_resources` | Remove temp files, npm cache, Chrome cache, or MCP logs (dry-run by default) |
| `get_process_tree` | Display the Claude/MCP/Node process tree |
| `monitor_start` | Show how to start continuous background monitoring |
| `get_health_history` | Tail the health log written by background monitoring |

Default alert thresholds: CPU > 80%, memory > 85%, disk > 90%, Chrome processes > 5.

## Development

```bash
npm test       # run 18 unit tests with node:test
npm start      # start the MCP server
```

The pure parsing logic lives in `lib/parsers.js` and is fully unit-tested without any I/O.

## License

MIT — see [LICENSE](LICENSE).
