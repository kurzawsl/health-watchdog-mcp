/**
 * Pure parsing functions for health-watchdog-mcp.
 * These functions take raw command output strings and return structured data.
 * No exec() calls here — all I/O stays in index.mjs.
 */

// Health thresholds (mirrored here so parsers can perform threshold checks)
export const THRESHOLDS = {
  cpu: 80,
  memory: 85,
  disk: 90,
  chromeProcesses: 5,
  nodeProcesses: 10,
  zombieAge: 300000,
};

/**
 * Parse a percentage value from command stdout.
 * Handles trailing '%', whitespace, and NaN.
 * @param {string} stdout - Raw stdout string (e.g. "72.3\n" or "72%")
 * @returns {number} Parsed percentage, or 0 on failure.
 */
export function parsePercentage(stdout) {
  const cleaned = (stdout || '').trim().replace('%', '');
  const value = parseFloat(cleaned);
  return isNaN(value) ? 0 : value;
}

/**
 * Parse `df -h` output into an array of disk entry objects.
 * Handles both Linux (6-column) and macOS (9-column) df -h output.
 *
 * Expected Linux format (6 cols):
 *   Filesystem      Size  Used Avail Use% Mounted on
 *   /dev/sda1        50G   20G   28G  42% /
 *
 * Expected macOS format (9 cols):
 *   Filesystem     512-blocks    Used Available Capacity iused ifree %iused Mounted on
 *   /dev/disk3s1s1 1953537528 3...
 *
 * @param {string} stdout - Raw df output string
 * @returns {Array<{filesystem:string, size:string, used:string, avail:string, pct:number, mountpoint:string}>}
 */
export function parseDfOutput(stdout) {
  const lines = (stdout || '').split('\n').filter(Boolean);
  // Skip header line
  const dataLines = lines.slice(1);
  const results = [];

  for (const line of dataLines) {
    // Collapse multiple spaces/tabs into single space
    const parts = line.trim().split(/\s+/);
    if (parts.length < 5) continue;

    // Linux df -h: Filesystem Size Used Avail Use% Mounted
    // macOS df -h:  Filesystem 512-blocks Used Available Capacity ... Mounted
    // We detect by checking if parts[4] looks like a percentage
    let filesystem, size, used, avail, pctStr, mountpoint;

    if (parts.length >= 6 && parts[4].endsWith('%')) {
      // Linux format
      [filesystem, size, used, avail, pctStr, mountpoint] = parts;
    } else if (parts.length >= 9 && parts[8].endsWith('%')) {
      // macOS format (capacity is column 8)
      filesystem = parts[0];
      size = parts[1];
      used = parts[2];
      avail = parts[3];
      pctStr = parts[8];
      mountpoint = parts[parts.length - 1];
    } else {
      // Fallback: treat last field as mountpoint, second-to-last as pct
      filesystem = parts[0];
      size = parts[1];
      used = parts[2];
      avail = parts[3];
      pctStr = parts[4];
      mountpoint = parts[parts.length - 1];
    }

    const pct = parseFloat((pctStr || '0').replace('%', '')) || 0;
    results.push({ filesystem, size, used, avail, pct, mountpoint });
  }

  return results;
}

/**
 * Parse `ps aux` output into an array of process objects.
 * Skips the header line and any empty lines.
 *
 * ps aux columns: USER PID %CPU %MEM VSZ RSS TTY STAT START TIME COMMAND
 *
 * @param {string} stdout - Raw ps aux output
 * @returns {Array<{user:string, pid:number, cpu:number, mem:number, cmd:string}>}
 */
export function parsePsAuxOutput(stdout) {
  const lines = (stdout || '').split('\n').filter(Boolean);
  const dataLines = lines[0] && lines[0].includes('PID') ? lines.slice(1) : lines;
  const results = [];

  for (const line of dataLines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 11) continue;

    const user = parts[0];
    const pid = parseInt(parts[1], 10);
    const cpu = parseFloat(parts[2]) || 0;
    const mem = parseFloat(parts[3]) || 0;
    // COMMAND starts at index 10
    const cmd = parts.slice(10).join(' ');

    results.push({ user, pid, cpu, mem, cmd });
  }

  return results;
}

/**
 * Count non-empty lines in a grep/pgrep output string.
 * Used to count Chrome or other process hits.
 *
 * @param {string} stdout - Multiline stdout from grep
 * @returns {number}
 */
export function countProcessLines(stdout) {
  return (stdout || '').split('\n').filter(l => l.trim()).length;
}

/**
 * Extract MCP server names from `ps aux | grep mcp | grep node` output.
 * Looks for the pattern `mcp-servers/<name>` in each line.
 *
 * @param {string} stdout - Multiline ps output
 * @returns {string[]} Unique list of server names
 */
export function extractMcpServerNames(stdout) {
  return (stdout || '')
    .split('\n')
    .filter(l => l.trim())
    .map(l => {
      const match = l.match(/mcp-servers\/([^/\s]+)/);
      return match ? match[1] : null;
    })
    .filter(Boolean);
}

/**
 * Parse `pgrep -l node` output into an array of {pid, name} objects.
 *
 * pgrep -l format:  <pid> <name>
 *
 * @param {string} stdout - Raw pgrep -l output
 * @returns {Array<{pid:number, name:string}>}
 */
export function parsePgrepOutput(stdout) {
  return (stdout || '')
    .split('\n')
    .filter(l => l.trim())
    .map(l => {
      const parts = l.trim().split(/\s+/);
      return {
        pid: parseInt(parts[0], 10),
        name: parts.slice(1).join(' '),
      };
    });
}

/**
 * Check whether a resource value exceeds its threshold.
 *
 * @param {'cpu'|'memory'|'disk'|'chromeProcesses'|'nodeProcesses'} resource
 * @param {number} value
 * @returns {boolean}
 */
export function exceedsThreshold(resource, value) {
  const threshold = THRESHOLDS[resource];
  if (threshold === undefined) return false;
  return value > threshold;
}

/**
 * Determine health status string for a metric.
 *
 * @param {string} resource
 * @param {number} value
 * @returns {'ok'|'warning'|'critical'}
 */
export function getHealthStatus(resource, value) {
  if (!exceedsThreshold(resource, value)) return 'ok';
  // Anything over threshold is 'critical' for now
  return 'critical';
}
