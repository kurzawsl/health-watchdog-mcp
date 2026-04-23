#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import {
  THRESHOLDS,
  parsePercentage,
  parsePsAuxOutput,
  countProcessLines,
  extractMcpServerNames,
  parsePgrepOutput,
} from './lib/parsers.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

// Surface process-level errors so they land in Claude Code logs instead of silently
// killing the stdio transport.
process.on('uncaughtException', (err) => {
  console.error(JSON.stringify({ type: 'uncaughtException', error: err?.stack || String(err), ts: new Date().toISOString() }));
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error(JSON.stringify({ type: 'unhandledRejection', reason: reason instanceof Error ? reason.stack : String(reason), ts: new Date().toISOString() }));
  process.exit(1);
});

class HealthWatchdogServer {
  constructor() {
    this.server = new Server(
      {
        name: 'health-watchdog-mcp',
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupHandlers();
  }

  setupHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'health_check_all',
          description: 'Run comprehensive health check on all systems',
          inputSchema: {
            type: 'object',
            properties: {
              autoFix: { type: 'boolean', description: 'Automatically fix issues if possible', default: false }
            },
          },
        },
        {
          name: 'check_system_resources',
          description: 'Check CPU, memory, and disk usage',
          inputSchema: {
            type: 'object',
            properties: {},
          },
        },
        {
          name: 'check_mcp_servers',
          description: 'Check health of all MCP servers',
          inputSchema: {
            type: 'object',
            properties: {},
          },
        },
        {
          name: 'check_chrome_processes',
          description: 'Check and manage Chrome/Chromium processes',
          inputSchema: {
            type: 'object',
            properties: {
              killZombies: { type: 'boolean', description: 'Kill zombie Chrome processes', default: false }
            },
          },
        },
        {
          name: 'check_node_processes',
          description: 'Check Node.js processes (MCP servers, etc.)',
          inputSchema: {
            type: 'object',
            properties: {
              showDetails: { type: 'boolean', description: 'Show detailed process info', default: false }
            },
          },
        },
        {
          name: 'check_docker',
          description: 'Check Docker containers status',
          inputSchema: {
            type: 'object',
            properties: {},
          },
        },
        {
          name: 'check_network',
          description: 'Check network connectivity to key services',
          inputSchema: {
            type: 'object',
            properties: {
              services: {
                type: 'array',
                items: { type: 'string' },
                description: 'List of URLs to check',
                default: ['https://api.github.com', 'https://google.com']
              }
            },
          },
        },
        {
          name: 'kill_process',
          description: 'Kill a process by PID or pattern',
          inputSchema: {
            type: 'object',
            properties: {
              pid: { type: 'number', description: 'Process ID' },
              pattern: { type: 'string', description: 'Process name pattern (alternative to PID)' },
              force: { type: 'boolean', description: 'Force kill (SIGKILL)', default: false }
            },
          },
        },
        {
          name: 'cleanup_resources',
          description: 'Clean up system resources (temp files, caches, etc.)',
          inputSchema: {
            type: 'object',
            properties: {
              targets: {
                type: 'array',
                items: { type: 'string', enum: ['temp', 'npm-cache', 'chrome-cache', 'logs'] },
                description: 'What to clean up',
                default: ['temp']
              },
              dryRun: { type: 'boolean', description: 'Show what would be deleted without deleting', default: true }
            },
          },
        },
        {
          name: 'get_process_tree',
          description: 'Get process tree for Claude-related processes',
          inputSchema: {
            type: 'object',
            properties: {},
          },
        },
        {
          name: 'monitor_start',
          description: 'Start background monitoring (writes to log file)',
          inputSchema: {
            type: 'object',
            properties: {
              interval: { type: 'number', description: 'Check interval in seconds', default: 30 },
              logPath: { type: 'string', description: 'Path to log file' }
            },
          },
        },
        {
          name: 'get_health_history',
          description: 'Get health check history from log',
          inputSchema: {
            type: 'object',
            properties: {
              lines: { type: 'number', description: 'Number of log lines to show', default: 50 }
            },
          },
        }
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        switch (name) {
          case 'health_check_all':
            return await this.healthCheckAll(args);
          case 'check_system_resources':
            return await this.checkSystemResources();
          case 'check_mcp_servers':
            return await this.checkMcpServers();
          case 'check_chrome_processes':
            return await this.checkChromeProcesses(args);
          case 'check_node_processes':
            return await this.checkNodeProcesses(args);
          case 'check_docker':
            return await this.checkDocker();
          case 'check_network':
            return await this.checkNetwork(args);
          case 'kill_process':
            return await this.killProcess(args);
          case 'cleanup_resources':
            return await this.cleanupResources(args);
          case 'get_process_tree':
            return await this.getProcessTree();
          case 'monitor_start':
            return await this.monitorStart(args);
          case 'get_health_history':
            return await this.getHealthHistory(args);
          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error) {
        return {
          content: [{ type: 'text', text: `Error: ${error.message}` }],
        };
      }
    });
  }

  async runCommand(cmd) {
    try {
      const { stdout, stderr } = await execAsync(cmd, { maxBuffer: 10 * 1024 * 1024 });
      return { success: true, stdout, stderr };
    } catch (error) {
      return { success: false, stdout: error.stdout || '', stderr: error.stderr || error.message };
    }
  }

  async healthCheckAll({ autoFix = false }) {
    let output = '# 🏥 System Health Report\n\n';
    output += `**Timestamp:** ${new Date().toISOString()}\n\n`;

    const issues = [];

    // System Resources
    output += '## 💻 System Resources\n\n';
    const resources = await this.getSystemResources();
    output += `| Metric | Value | Status |\n`;
    output += `|--------|-------|--------|\n`;
    output += `| CPU | ${resources.cpu}% | ${resources.cpu > THRESHOLDS.cpu ? '🔴' : '✅'} |\n`;
    output += `| Memory | ${resources.memory}% | ${resources.memory > THRESHOLDS.memory ? '🔴' : '✅'} |\n`;
    output += `| Disk | ${resources.disk}% | ${resources.disk > THRESHOLDS.disk ? '🔴' : '✅'} |\n\n`;

    if (resources.cpu > THRESHOLDS.cpu) issues.push('High CPU usage');
    if (resources.memory > THRESHOLDS.memory) issues.push('High memory usage');
    if (resources.disk > THRESHOLDS.disk) issues.push('High disk usage');

    // Chrome Processes
    output += '## 🌐 Chrome Processes\n\n';
    const chrome = await this.getChromeProcessCount();
    output += `**Count:** ${chrome.count} (Threshold: ${THRESHOLDS.chromeProcesses})\n`;
    output += `**Status:** ${chrome.count > THRESHOLDS.chromeProcesses ? '🔴 Too many processes' : '✅ OK'}\n\n`;

    if (chrome.count > THRESHOLDS.chromeProcesses) {
      issues.push(`Too many Chrome processes (${chrome.count})`);
      if (autoFix) {
        output += '🔧 **Auto-fixing:** Killing excess Chrome processes...\n';
        await this.killExcessChromeProcesses();
      }
    }

    // Node Processes
    output += '## 📦 Node Processes\n\n';
    const node = await this.getNodeProcessCount();
    output += `**Count:** ${node.count}\n`;
    output += `**MCP Servers:** ${node.mcpServers.join(', ') || 'None detected'}\n\n`;

    // Docker
    output += '## 🐳 Docker\n\n';
    const docker = await this.runCommand('docker ps --format "table {{.Names}}\t{{.Status}}" 2>/dev/null');
    if (docker.success) {
      output += '```\n' + docker.stdout + '```\n\n';
    } else {
      output += 'Docker not running or not installed\n\n';
    }

    // Network
    output += '## 🌍 Network\n\n';
    const network = await this.checkNetworkConnectivity(['https://api.github.com', 'https://google.com']);
    network.forEach(n => {
      output += `${n.success ? '✅' : '❌'} ${n.url} (${n.latency}ms)\n`;
    });
    output += '\n';

    // Summary
    output += '## 📊 Summary\n\n';
    if (issues.length === 0) {
      output += '✅ **All systems healthy!**\n';
    } else {
      output += `⚠️ **${issues.length} issue(s) detected:**\n`;
      issues.forEach(i => output += `- ${i}\n`);
    }

    return { content: [{ type: 'text', text: output }] };
  }

  async getSystemResources() {
    const cpu = await this.runCommand("top -l 1 | grep 'CPU usage' | awk '{print $3}' | tr -d '%'");
    const memory = await this.runCommand("memory_pressure | grep 'System-wide memory free percentage' | awk '{print 100-$5}'");
    const disk = await this.runCommand("df -h / | tail -1 | awk '{print $5}' | tr -d '%'");

    return {
      cpu: parsePercentage(cpu.stdout),
      memory: parsePercentage(memory.stdout),
      disk: parsePercentage(disk.stdout),
    };
  }

  async checkSystemResources() {
    const resources = await this.getSystemResources();

    let output = '## System Resources\n\n';
    output += `**CPU Usage:** ${resources.cpu}%\n`;
    output += `**Memory Usage:** ${resources.memory}%\n`;
    output += `**Disk Usage:** ${resources.disk}%\n`;

    return { content: [{ type: 'text', text: output }] };
  }

  async getChromeProcessCount() {
    const result = await this.runCommand("pgrep -l -f 'Chrome|Chromium|chrome' 2>/dev/null | wc -l");
    return {
      count: parseInt(result.stdout) || 0
    };
  }

  async checkChromeProcesses({ killZombies = false }) {
    const result = await this.runCommand("ps aux | grep -E 'Chrome|Chromium|chrome' | grep -v grep");

    let output = '## Chrome Processes\n\n';
    if (result.stdout) {
      output += '```\n' + result.stdout + '```\n\n';

      const count = countProcessLines(result.stdout);
      output += `**Total:** ${count} processes\n`;

      if (killZombies && count > THRESHOLDS.chromeProcesses) {
        output += '\n🔧 Killing excess Chrome processes...\n';
        await this.killExcessChromeProcesses();
        output += '✅ Done\n';
      }
    } else {
      output += 'No Chrome processes running\n';
    }

    return { content: [{ type: 'text', text: output }] };
  }

  async killExcessChromeProcesses() {
    await this.runCommand("pkill -9 -f 'Chrome Helper'");
  }

  async getNodeProcessCount() {
    const result = await this.runCommand("pgrep -l node 2>/dev/null");
    const processes = parsePgrepOutput(result.stdout);

    // Check for MCP servers
    const mcpCheck = await this.runCommand("ps aux | grep 'mcp' | grep node | grep -v grep");
    const mcpServers = extractMcpServerNames(mcpCheck.stdout);

    return {
      count: processes.length,
      mcpServers
    };
  }

  async checkNodeProcesses({ showDetails = false }) {
    const node = await this.getNodeProcessCount();

    let output = '## Node Processes\n\n';
    output += `**Count:** ${node.count}\n`;
    output += `**MCP Servers:** ${node.mcpServers.length}\n`;

    if (node.mcpServers.length > 0) {
      output += '\n**Running MCP Servers:**\n';
      node.mcpServers.forEach(s => output += `- ${s}\n`);
    }

    if (showDetails) {
      const details = await this.runCommand("ps aux | grep node | grep -v grep");
      output += '\n**Details:**\n```\n' + details.stdout + '```\n';
    }

    return { content: [{ type: 'text', text: output }] };
  }

  async checkMcpServers() {
    const mcpDir = path.join(os.homedir(), '.claude', 'mcp-servers');

    let output = '## MCP Servers\n\n';

    try {
      const servers = fs.readdirSync(mcpDir).filter(f => {
        const stat = fs.statSync(path.join(mcpDir, f));
        return stat.isDirectory();
      });

      output += `**Found:** ${servers.length} servers\n\n`;

      for (const server of servers) {
        const serverPath = path.join(mcpDir, server);
        const hasPackage = fs.existsSync(path.join(serverPath, 'package.json'));
        const hasIndex = fs.existsSync(path.join(serverPath, 'index.mjs')) ||
          fs.existsSync(path.join(serverPath, 'index.js'));

        const status = hasPackage && hasIndex ? '✅' : '⚠️';
        output += `${status} ${server}\n`;
      }
    } catch (e) {
      output += `Error reading MCP servers directory: ${e.message}\n`;
    }

    return { content: [{ type: 'text', text: output }] };
  }

  async checkDocker() {
    const result = await this.runCommand('docker ps -a --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}" 2>/dev/null');

    let output = '## Docker Containers\n\n';
    if (result.success) {
      output += '```\n' + result.stdout + '```\n';
    } else {
      output += 'Docker not available: ' + result.stderr;
    }

    return { content: [{ type: 'text', text: output }] };
  }

  async checkNetworkConnectivity(urls) {
    const results = [];

    for (const url of urls) {
      // Validate URL: must parse and use http or https scheme
      let parsedUrl;
      try {
        parsedUrl = new URL(url);
      } catch {
        results.push({ url, success: false, latency: 0, statusCode: 'INVALID_URL' });
        continue;
      }
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        results.push({ url, success: false, latency: 0, statusCode: 'INVALID_SCHEME' });
        continue;
      }

      const start = Date.now();
      let stdout = '';
      let success = false;
      try {
        const res = await execFileAsync('curl', [
          '-s', '-o', '/dev/null', '-w', '%{http_code}',
          '--connect-timeout', '5', url
        ], { maxBuffer: 10 * 1024 * 1024 });
        stdout = res.stdout || '';
        success = true;
      } catch (err) {
        stdout = (err.stdout || '').trim();
        success = false;
      }
      const latency = Date.now() - start;

      results.push({
        url,
        success: success && stdout.trim() === '200',
        latency,
        statusCode: stdout.trim()
      });
    }

    return results;
  }

  async checkNetwork({ services = ['https://api.github.com', 'https://google.com'] }) {
    const results = await this.checkNetworkConnectivity(services);

    let output = '## Network Connectivity\n\n';
    results.forEach(r => {
      const icon = r.success ? '✅' : '❌';
      output += `${icon} ${r.url}\n`;
      output += `   Status: ${r.statusCode}, Latency: ${r.latency}ms\n\n`;
    });

    return { content: [{ type: 'text', text: output }] };
  }

  async killProcess({ pid, pattern, force = false }) {
    // Whitelist of allowed signal values (numeric forms used by pkill/kill)
    const ALLOWED_SIGNALS = new Set(['-9', '-15', '-1', '-2', '-10', '-12',
      'TERM', 'KILL', 'HUP', 'INT', 'USR1', 'USR2',
      'SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGINT', 'SIGUSR1', 'SIGUSR2']);

    const signal = force ? '-9' : '-15';
    if (!ALLOWED_SIGNALS.has(signal)) {
      throw new Error(`Invalid signal: ${signal}`);
    }

    let result;

    if (pid) {
      // pid is coerced to number by the schema; pass as string arg — no shell
      const pidNum = Number(pid);
      if (!Number.isInteger(pidNum) || pidNum <= 0) {
        throw new Error(`Invalid PID: ${pid}`);
      }
      try {
        await execFileAsync('kill', [signal, String(pidNum)], { maxBuffer: 1024 * 1024 });
        result = { success: true, stderr: '' };
      } catch (err) {
        result = { success: false, stderr: err.stderr || err.message };
      }
    } else if (pattern) {
      // Pass pattern as a literal argument — no shell interpolation possible
      try {
        await execFileAsync('pkill', [signal, '-f', pattern], { maxBuffer: 1024 * 1024 });
        result = { success: true, stderr: '' };
      } catch (err) {
        // pkill exits 1 when no process matched — treat as non-fatal
        result = { success: err.code === 1 ? true : false, stderr: err.stderr || err.message };
      }
    } else {
      throw new Error('Either pid or pattern is required');
    }

    let output = '## Kill Process\n\n';
    output += result.success ? '✅ Process(es) terminated\n' : `❌ Failed: ${result.stderr}\n`;

    return { content: [{ type: 'text', text: output }] };
  }

  async cleanupResources({ targets = ['temp'], dryRun = true }) {
    let output = '## Resource Cleanup\n\n';
    output += dryRun ? '**Mode:** Dry Run (no changes made)\n\n' : '**Mode:** Execute\n\n';

    for (const target of targets) {
      output += `### ${target}\n`;

      let paths = [];
      switch (target) {
        case 'temp':
          paths = ['/tmp/claude-*', '/tmp/mcp-*'];
          break;
        case 'npm-cache':
          paths = [path.join(os.homedir(), '.npm', '_cacache')];
          break;
        case 'chrome-cache':
          paths = [path.join(os.homedir(), 'Library', 'Caches', 'Google', 'Chrome')];
          break;
        case 'logs':
          paths = [path.join(os.homedir(), '.claude', 'mcp-servers', '*', 'logs')];
          break;
      }

      for (const p of paths) {
        if (dryRun) {
          const result = await this.runCommand(`ls -la ${p} 2>/dev/null | head -10`);
          output += `Would clean: ${p}\n${result.stdout || 'No files found'}\n\n`;
        } else {
          const result = await this.runCommand(`rm -rf ${p}`);
          output += `Cleaned: ${p}\n`;
        }
      }
    }

    return { content: [{ type: 'text', text: output }] };
  }

  async getProcessTree() {
    const result = await this.runCommand("pstree -p $$ 2>/dev/null || ps -ef | grep -E 'claude|mcp|node' | grep -v grep");

    let output = '## Process Tree\n\n```\n' + (result.stdout || result.stderr) + '\n```';

    return { content: [{ type: 'text', text: output }] };
  }

  async monitorStart({ interval = 30, logPath }) {
    const log = logPath || path.join(os.homedir(), '.claude', 'health-watchdog.log');

    // This would need to be run as a daemon in production
    // For now, we just indicate how to run it
    let output = '## Start Monitoring\n\n';
    output += `To start continuous monitoring, run:\n\n`;
    output += '```bash\n';
    output += `while true; do\n`;
    output += `  node ~/.claude/mcp-servers/health-watchdog-mcp/index.mjs health_check_all >> ${log} 2>&1\n`;
    output += `  sleep ${interval}\n`;
    output += `done &\n`;
    output += '```\n\n';
    output += `Log file: ${log}`;

    return { content: [{ type: 'text', text: output }] };
  }

  async getHealthHistory({ lines = 50 }) {
    // Coerce to integer and clamp to [1, 10000] to prevent injection via the lines arg
    const safeLines = Math.min(10000, Math.max(1, Math.trunc(Number(lines)) || 50));

    const log = path.join(os.homedir(), '.claude', 'health-watchdog.log');

    let stdout = '';
    let success = false;
    try {
      const res = await execFileAsync('tail', ['-n', String(safeLines), log],
        { maxBuffer: 10 * 1024 * 1024 });
      stdout = res.stdout || '';
      success = true;
    } catch (err) {
      // tail exits non-zero when the file doesn't exist — not a hard error
      stdout = err.stdout || '';
      success = false;
    }

    let output = '## Health History\n\n';
    if (success && stdout) {
      output += '```\n' + stdout + '```';
    } else {
      output += 'No health history found. Start monitoring first.';
    }

    return { content: [{ type: 'text', text: output }] };
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error('Health Watchdog MCP server running');
  }
}

const server = new HealthWatchdogServer();
server.run().catch(console.error);
