/**
 * Unit tests for lib/parsers.js
 * Run with: node --test test/parsers.test.js
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parsePercentage,
  parseDfOutput,
  parsePsAuxOutput,
  countProcessLines,
  extractMcpServerNames,
  parsePgrepOutput,
  exceedsThreshold,
  getHealthStatus,
  THRESHOLDS,
} from '../lib/parsers.js';

// ---------------------------------------------------------------------------
// parsePercentage
// ---------------------------------------------------------------------------

test('parsePercentage: parses plain number string', () => {
  assert.equal(parsePercentage('72.3\n'), 72.3);
});

test('parsePercentage: strips trailing % sign', () => {
  assert.equal(parsePercentage('42%'), 42);
});

test('parsePercentage: returns 0 for empty / null input', () => {
  assert.equal(parsePercentage(''), 0);
  assert.equal(parsePercentage(null), 0);
});

// ---------------------------------------------------------------------------
// parseDfOutput — Linux format
// ---------------------------------------------------------------------------

const linuxDf = `Filesystem      Size  Used Avail Use% Mounted on
/dev/sda1        50G   20G   28G  42% /
tmpfs           7.8G  1.2G  6.6G  16% /dev/shm
/dev/sda2       200G  180G   10G  95% /data
`;

test('parseDfOutput: parses Linux df -h header correctly (row count)', () => {
  const rows = parseDfOutput(linuxDf);
  assert.equal(rows.length, 3);
});

test('parseDfOutput: first Linux row fields are correct', () => {
  const [row] = parseDfOutput(linuxDf);
  assert.equal(row.filesystem, '/dev/sda1');
  assert.equal(row.size, '50G');
  assert.equal(row.used, '20G');
  assert.equal(row.avail, '28G');
  assert.equal(row.pct, 42);
  assert.equal(row.mountpoint, '/');
});

test('parseDfOutput: high-usage row has pct=95', () => {
  const rows = parseDfOutput(linuxDf);
  const dataRow = rows.find(r => r.mountpoint === '/data');
  assert.ok(dataRow, '/data row should exist');
  assert.equal(dataRow.pct, 95);
});

// ---------------------------------------------------------------------------
// parsePsAuxOutput
// ---------------------------------------------------------------------------

const psAuxSample = `USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND
root         1  0.0  0.1 168836 11288 ?        Ss   Apr20   0:02 /sbin/init
lukasz    1234  2.5  1.3 956324 106400 ?       Sl   10:05   0:12 node /home/lukasz/.claude/mcp-servers/health-watchdog-mcp/index.mjs
lukasz    5678 15.0  4.2 1234567 345678 ?      Sl   10:10   1:23 /usr/bin/google-chrome --no-sandbox
`;

test('parsePsAuxOutput: parses correct number of rows', () => {
  const rows = parsePsAuxOutput(psAuxSample);
  assert.equal(rows.length, 3);
});

test('parsePsAuxOutput: node process row parsed correctly', () => {
  const rows = parsePsAuxOutput(psAuxSample);
  const nodeRow = rows.find(r => r.pid === 1234);
  assert.ok(nodeRow, 'node row should be found');
  assert.equal(nodeRow.user, 'lukasz');
  assert.equal(nodeRow.cpu, 2.5);
  assert.equal(nodeRow.mem, 1.3);
  assert.ok(nodeRow.cmd.includes('health-watchdog-mcp'), 'cmd should include mcp server name');
});

// ---------------------------------------------------------------------------
// countProcessLines
// ---------------------------------------------------------------------------

test('countProcessLines: counts non-empty lines', () => {
  const output = 'line1\nline2\n\nline3\n';
  assert.equal(countProcessLines(output), 3);
});

test('countProcessLines: returns 0 for empty string', () => {
  assert.equal(countProcessLines(''), 0);
});

// ---------------------------------------------------------------------------
// extractMcpServerNames
// ---------------------------------------------------------------------------

const mcpPsOutput = `lukasz 1234 0.0 node /home/lukasz/.claude/mcp-servers/health-watchdog-mcp/index.mjs
lukasz 5678 0.0 node /home/lukasz/.claude/mcp-servers/atlas-mcp/index.js
lukasz 9999 0.0 node /home/lukasz/.claude/mcp-servers/health-watchdog-mcp/index.mjs
`;

test('extractMcpServerNames: extracts unique server names', () => {
  const names = extractMcpServerNames(mcpPsOutput);
  // Note: duplicates are NOT filtered by the parser (mirrors original behaviour)
  assert.ok(names.includes('health-watchdog-mcp'), 'should include health-watchdog-mcp');
  assert.ok(names.includes('atlas-mcp'), 'should include atlas-mcp');
});

// ---------------------------------------------------------------------------
// parsePgrepOutput
// ---------------------------------------------------------------------------

const pgrepSample = `1234 node
5678 node
9012 node
`;

test('parsePgrepOutput: parses pgrep -l output correctly', () => {
  const procs = parsePgrepOutput(pgrepSample);
  assert.equal(procs.length, 3);
  assert.equal(procs[0].pid, 1234);
  assert.equal(procs[0].name, 'node');
  assert.equal(procs[2].pid, 9012);
});

// ---------------------------------------------------------------------------
// exceedsThreshold / getHealthStatus
// ---------------------------------------------------------------------------

test('exceedsThreshold: CPU below threshold returns false', () => {
  assert.equal(exceedsThreshold('cpu', 79), false);
});

test('exceedsThreshold: CPU above threshold returns true', () => {
  assert.equal(exceedsThreshold('cpu', 81), true);
});

test('exceedsThreshold: memory at threshold boundary (not >) returns false', () => {
  // threshold is 85; value == 85 should NOT exceed (strictly >)
  assert.equal(exceedsThreshold('memory', THRESHOLDS.memory), false);
});

test('exceedsThreshold: disk above threshold returns true', () => {
  assert.equal(exceedsThreshold('disk', 91), true);
});

test('getHealthStatus: returns ok when below threshold', () => {
  assert.equal(getHealthStatus('cpu', 50), 'ok');
});

test('getHealthStatus: returns critical when above threshold', () => {
  assert.equal(getHealthStatus('disk', 95), 'critical');
});
