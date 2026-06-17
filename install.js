#!/usr/bin/env node
/**
 * mcp-setup-tool — interactive MCP installer + config health checker.
 * Zero dependencies (Node 16+ built-ins only).
 *
 * Usage:
 *   npx mcp-setup-tool              # interactive installer
 *   mcp-setup-tool --dry-run        # print the merged config instead of writing
 *   mcp-setup-tool --list           # list all known servers (free + pro) and exit
 *   mcp-setup-tool --check [file]   # scan a config for rot (archived servers,
 *                                     missing recommended core, malformed entries)
 *                                     and print a concrete fix for each
 *
 * It reads configs/servers.json (the verified source of truth). The 6 FREE
 * zero-config servers install directly; the 18 PRO servers (API-key / OAuth /
 * remote) are known to --list and --check but the installer prints an upsell to
 * the verified Pro pack instead of writing a guessed config.
 *
 * Pro pack (18 verified premium configs + live-replacement map):
 *   https://tuckertech7.gumroad.com/l/MCPSetupTool
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const ROOT = __dirname;
const SERVERS_PATH = path.join(ROOT, 'configs', 'servers.json');
const PRO_URL = 'https://tuckertech7.gumroad.com/l/MCPSetupTool';

const DRY_RUN = process.argv.includes('--dry-run');
const LIST_ONLY = process.argv.includes('--list');
const CHECK_ONLY = process.argv.includes('--check');

function loadPack() {
  let raw;
  try {
    raw = fs.readFileSync(SERVERS_PATH, 'utf8');
  } catch (e) {
    fail(`Could not read ${SERVERS_PATH}. Reinstall the package or run from inside it. (${e.message})`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    fail(`configs/servers.json is not valid JSON: ${e.message}`);
  }
  if (!parsed || !Array.isArray(parsed.servers)) {
    fail('configs/servers.json is missing a "servers" array.');
  }
  return parsed;
}

function loadServers() {
  return loadPack().servers;
}

function fail(msg) {
  console.error('\nError: ' + msg);
  process.exit(1);
}

function isFree(server) {
  return server.tier === 'free';
}

// Strip keys that are not part of an mcpServers entry, and adapt remote shape
// for the chosen client. Returns the JSON-ready config block for one server.
// Only ever called for FREE servers (pro servers carry no `config`).
function blockFor(server, client) {
  const cfg = JSON.parse(JSON.stringify(server.config));
  // Cursor uses { url } for remote; Claude uses { type:"http", url }.
  if (server.transport === 'remote-http' && client === 'cursor' && cfg.type) {
    delete cfg.type;
  }
  return cfg;
}

const CLIENTS = {
  'claude-code': {
    label: 'Claude Code (project .mcp.json)',
    file: () => path.join(process.cwd(), '.mcp.json'),
    schemaKey: 'mcpServers',
  },
  'claude-desktop': {
    label: 'Claude Desktop (claude_desktop_config.json)',
    file: () => {
      if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
      }
      if (process.platform === 'win32') {
        return path.join(process.env.APPDATA || os.homedir(), 'Claude', 'claude_desktop_config.json');
      }
      // Linux / other: best-effort default
      return path.join(os.homedir(), '.config', 'Claude', 'claude_desktop_config.json');
    },
    schemaKey: 'mcpServers',
  },
  'cursor': {
    label: 'Cursor (~/.cursor/mcp.json)',
    file: () => path.join(os.homedir(), '.cursor', 'mcp.json'),
    schemaKey: 'mcpServers',
  },
};

function readExisting(file) {
  if (!fs.existsSync(file)) return {};
  try {
    const txt = fs.readFileSync(file, 'utf8').trim();
    if (!txt) return {};
    return JSON.parse(txt);
  } catch (e) {
    fail(`Your existing config ${file} is not valid JSON, so merging would risk corrupting it. Fix or move it, then re-run. (${e.message})`);
  }
}

function mergeConfig(existing, picks, client) {
  const out = JSON.parse(JSON.stringify(existing));
  const key = CLIENTS[client].schemaKey;
  if (!out[key] || typeof out[key] !== 'object') out[key] = {};
  const added = [];
  const overwritten = [];
  for (const s of picks) {
    if (out[key][s.id]) overwritten.push(s.id);
    else added.push(s.id);
    out[key][s.id] = blockFor(s, client);
  }
  return { out, added, overwritten };
}

// Queue-based input so it works identically for an interactive TTY and for
// piped stdin (where readline's close event can otherwise drop a pending
// question before its line is delivered).
function makePrompter(rl) {
  const lineQueue = [];
  const waiters = [];
  let closed = false;

  rl.on('line', (line) => {
    if (waiters.length) waiters.shift()(line);
    else lineQueue.push(line);
  });
  rl.on('close', () => {
    closed = true;
    while (waiters.length) waiters.shift()(null); // signal EOF
  });

  return function ask(q) {
    process.stdout.write(q);
    return new Promise((resolve) => {
      const deliver = (line) => resolve(line == null ? '' : String(line).trim());
      if (lineQueue.length) deliver(lineQueue.shift());
      else if (closed) deliver(null);
      else waiters.push(deliver);
    });
  };
}

function statusTag(s) {
  switch (s.status) {
    case 'archived': return ' [ARCHIVED]';
    case 'community': return ' [COMMUNITY]';
    case 'community-active': return ' [3RD-PARTY]';
    default: return '';
  }
}

function tierTag(s) {
  return isFree(s) ? ' [FREE]' : ' [PRO]';
}

// ---------------------------------------------------------------------------
// `--check` — scan the user's CURRENT config and report rot.
// Uses the FULL metadata for all 24 servers (free knowledge), so it is just as
// powerful as the paid pack's checker.
// ---------------------------------------------------------------------------

// Flatten every string in a config entry (command, args, env values, url) so we
// can scan it for archived package names regardless of where they sit.
function entryStrings(entry) {
  const out = [];
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'string') { out.push(v); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') { Object.values(v).forEach(walk); return; }
    out.push(String(v));
  };
  walk(entry);
  return out;
}

// A well-formed entry is either a stdio server (has a string `command`) or a
// remote server (has a string `url`, optionally with type "http"/"sse").
function malformedReason(name, entry) {
  if (entry == null || typeof entry !== 'object' || Array.isArray(entry)) {
    return 'entry is not a JSON object.';
  }
  const hasCommand = typeof entry.command === 'string' && entry.command.trim() !== '';
  const hasUrl = typeof entry.url === 'string' && entry.url.trim() !== '';
  if (!hasCommand && !hasUrl) {
    return 'missing both "command" (stdio) and "url" (remote) — an MCP entry needs one of them.';
  }
  if (hasCommand && entry.args != null && !Array.isArray(entry.args)) {
    return '"args" must be an array of strings.';
  }
  if (hasCommand && entry.env != null && (typeof entry.env !== 'object' || Array.isArray(entry.env))) {
    return '"env" must be an object of NAME: value pairs.';
  }
  if (hasUrl && entry.type != null && !['http', 'sse', 'streamable-http'].includes(entry.type)) {
    return `remote "type" is "${entry.type}" — expected "http" (Claude) or omitted (Cursor).`;
  }
  return null;
}

function locateConfigFiles() {
  const out = [];
  for (const key of Object.keys(CLIENTS)) {
    const file = CLIENTS[key].file();
    if (fs.existsSync(file)) out.push({ client: key, label: CLIENTS[key].label, file });
  }
  // Common project-local files the per-client default() doesn't cover.
  const extra = [
    { client: 'claude-code', label: 'Claude Code (project .mcp.json)', file: path.join(process.cwd(), '.mcp.json') },
    { client: 'cursor', label: 'Cursor (project .cursor/mcp.json)', file: path.join(process.cwd(), '.cursor', 'mcp.json') },
  ];
  for (const e of extra) {
    if (fs.existsSync(e.file) && !out.some((o) => o.file === e.file)) out.push(e);
  }
  return out;
}

function targetFromArgv() {
  // Allow `--check <path>` so it works on any file, including in tests/CI.
  const i = process.argv.indexOf('--check');
  const next = i >= 0 ? process.argv[i + 1] : undefined;
  if (next && !next.startsWith('--')) return next;
  return null;
}

// For a malformed/archived entry, point the user at the right resource. Free
// servers can be re-installed locally; pro servers route to the Pro pack.
function fixSource(server) {
  if (!server) return 'Compare against the correct MCP shape (stdio needs "command"; remote needs "url").';
  if (isFree(server)) {
    return `re-run the installer and pick ${server.name} (it ships free), or copy its block from configs/SERVERS.md.`;
  }
  return `the verified config for ${server.name} is in the Pro pack: ${PRO_URL}`;
}

function checkConfig(file, pack) {
  console.log('\n=== mcp-setup-tool — health check ===');
  console.log('Scanning: ' + file + '\n');

  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8').trim();
  } catch (e) {
    fail(`Could not read ${file}. (${e.message})`);
  }
  if (!raw) {
    console.log('That file is empty — nothing configured yet. Run the installer to add servers.');
    return 0;
  }
  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (e) {
    console.log('PROBLEM: the whole file is not valid JSON — your client is likely ignoring it.');
    console.log('  ' + e.message);
    console.log('\n  Fix: paste the file into any JSON validator, fix the syntax error, and re-run --check.');
    console.log('  (The installer always backs up before writing, so a fresh re-run is safe too.)');
    return 1;
  }

  const servers = cfg.mcpServers && typeof cfg.mcpServers === 'object' && !Array.isArray(cfg.mcpServers)
    ? cfg.mcpServers
    : null;
  if (!servers) {
    console.log('No "mcpServers" object found in this file. If you expected servers here, the key may be misspelled.');
    return 1;
  }

  const archived = Array.isArray(pack.archived_packages) ? pack.archived_packages : [];
  const byId = {};
  for (const s of pack.servers) byId[s.id] = s;

  const findings = { archived: [], malformed: [] };
  const present = new Set(Object.keys(servers));

  for (const [name, entry] of Object.entries(servers)) {
    // 1. Malformed entry?
    const bad = malformedReason(name, entry);
    if (bad) {
      findings.malformed.push({ name, reason: bad });
      continue; // can't reliably scan strings of a malformed entry
    }
    // 2. Archived / dead package referenced?
    const strs = entryStrings(entry);
    for (const a of archived) {
      if (strs.some((s) => s.includes(a.match))) {
        findings.archived.push({ name, hit: a });
        break;
      }
    }
  }

  // 3. Missing recommended servers (the zero-config core everyone benefits from).
  // These are exactly the free servers, so the installer can add them for you.
  const RECOMMENDED = ['filesystem', 'fetch', 'memory', 'git', 'sequentialthinking'];
  const missing = RECOMMENDED.filter((id) => {
    if (present.has(id)) return false;
    // also treat an alias-y key match as "present enough"
    return !Object.keys(servers).some((k) => k.toLowerCase().includes(id));
  });

  let issues = 0;

  if (findings.archived.length) {
    issues += findings.archived.length;
    console.log(`ARCHIVED / DEAD servers (${findings.archived.length}) — these still install but are unmaintained:`);
    for (const f of findings.archived) {
      const replacement = byId[f.hit.replacement_id];
      console.log(`  x "${f.name}" -> references ${f.hit.match}`);
      console.log(`      ${f.hit.label}: ${f.hit.reason}`);
      console.log(`      Fix: ${f.hit.fix}`);
      if (replacement && !isFree(replacement)) {
        console.log(`      -> Verified config for "${replacement.name}" is in the Pro pack: ${PRO_URL}`);
      }
    }
    console.log('');
  }

  if (findings.malformed.length) {
    issues += findings.malformed.length;
    console.log(`MALFORMED entries (${findings.malformed.length}) — your client probably can't load these:`);
    for (const f of findings.malformed) {
      console.log(`  x "${f.name}": ${f.reason}`);
      console.log(`      Fix: ${fixSource(byId[f.name])}`);
    }
    console.log('');
  }

  if (missing.length) {
    console.log(`MISSING recommended servers (${missing.length}) — zero-config, no API key, useful to almost everyone:`);
    for (const id of missing) {
      const s = byId[id];
      console.log(`  - ${s ? s.name : id}${s ? ' — ' + s.what : ''}`);
    }
    console.log('      Add: re-run the installer (npx mcp-setup-tool) and pick them — all free.\n');
  }

  if (issues === 0 && missing.length === 0) {
    console.log('All clear. No archived servers, no malformed entries, and the recommended core is present.');
  } else {
    console.log('Summary: ' + issues + ' issue(s) to fix' + (missing.length ? `, ${missing.length} recommended server(s) you could add.` : '.'));
    console.log('Re-run this anytime your setup might have rotted: mcp-setup-tool --check');
  }
  return issues;
}

async function runCheck() {
  const pack = loadPack();
  const explicit = targetFromArgv();
  if (explicit) {
    if (!fs.existsSync(explicit)) fail(`File not found: ${explicit}`);
    checkConfig(explicit, pack);
    return;
  }
  const found = locateConfigFiles();
  if (found.length === 0) {
    console.log('\n=== mcp-setup-tool — health check ===');
    console.log('No MCP config file found in the usual locations:');
    const locations = new Set();
    for (const key of Object.keys(CLIENTS)) locations.add(CLIENTS[key].file());
    locations.add(path.join(process.cwd(), '.mcp.json'));
    locations.add(path.join(process.cwd(), '.cursor', 'mcp.json'));
    for (const loc of locations) console.log('  - ' + loc);
    console.log('\nNothing to check yet. Run `npx mcp-setup-tool` to create one, or pass a path: mcp-setup-tool --check <file>.');
    return;
  }
  if (found.length === 1) {
    checkConfig(found[0].file, pack);
    return;
  }
  // Multiple configs — let the user pick which to scan.
  const rl = readline.createInterface({ input: process.stdin });
  const ask = makePrompter(rl);
  console.log('\n=== mcp-setup-tool — health check ===');
  console.log('Found multiple config files. Which do you want to scan?');
  found.forEach((f, i) => console.log(`  ${i + 1}. ${f.label} — ${f.file}`));
  console.log(`  ${found.length + 1}. All of them`);
  let pick = '';
  while (!pick) {
    const a = await ask(`Enter 1-${found.length + 1}: `);
    const idx = parseInt(a, 10) - 1;
    if (idx === found.length) { found.forEach((f) => checkConfig(f.file, pack)); pick = 'all'; }
    else if (idx >= 0 && idx < found.length) { checkConfig(found[idx].file, pack); pick = found[idx].file; }
    else console.log('  Please enter a valid number.');
  }
  rl.close();
}

async function main() {
  const servers = loadServers();
  const freeServers = servers.filter(isFree);
  const proServers = servers.filter((s) => !isFree(s));

  if (LIST_ONLY) {
    console.log('\nKnown MCP servers (' + servers.length + ' total: ' + freeServers.length + ' free, ' + proServers.length + ' pro):\n');
    console.log('FREE — ready to install (zero config, no API key):');
    freeServers.forEach((s, i) => {
      console.log(`  ${String(i + 1).padStart(2)}. ${s.name}${statusTag(s)} — ${s.what}`);
    });
    console.log('\nPRO — verified configs in the Pro pack (' + PRO_URL + '):');
    proServers.forEach((s, i) => {
      console.log(`  ${String(i + 1 + freeServers.length).padStart(2)}. ${s.name}${statusTag(s)} — ${s.what}`);
    });
    console.log('\n--check scans your config for ALL ' + servers.length + ' servers (archived/malformed/missing). It is fully free.');
    process.exit(0);
  }

  console.log('\n=== mcp-setup-tool installer ===');
  console.log(`Installable now (free, zero-config): ${freeServers.length} servers.` + (DRY_RUN ? '  (DRY RUN — nothing will be written)' : ''));
  console.log(`${proServers.length} premium servers (API key / OAuth / remote) have verified configs in the Pro pack: ${PRO_URL}`);

  const rl = readline.createInterface({ input: process.stdin });
  const ask = makePrompter(rl);

  // 1. Choose client.
  console.log('\nWhich client are you configuring?');
  const clientKeys = Object.keys(CLIENTS);
  clientKeys.forEach((k, i) => console.log(`  ${i + 1}. ${CLIENTS[k].label}`));
  let client;
  while (!client) {
    const a = await ask(`Enter 1-${clientKeys.length}: `);
    const idx = parseInt(a, 10) - 1;
    if (idx >= 0 && idx < clientKeys.length) client = clientKeys[idx];
    else console.log('  Please enter a valid number.');
  }

  // 2. Choose servers. The list shows all 24 (so users see the full menu) but
  //    PRO picks route to the upsell instead of being written.
  console.log('\nPick servers (comma-separated numbers, or "all"):\n');
  servers.forEach((s, i) => {
    console.log(`  ${String(i + 1).padStart(2)}. ${s.name}${tierTag(s)}${statusTag(s)} — ${s.what}`);
  });
  let selected = [];
  while (selected.length === 0) {
    const a = await ask('\nYour pick: ');
    if (a.toLowerCase() === 'all') {
      selected = servers.slice();
      break;
    }
    const chosen = new Set();
    for (const tok of a.split(',').map((t) => t.trim()).filter(Boolean)) {
      const idx = parseInt(tok, 10) - 1;
      if (idx >= 0 && idx < servers.length) chosen.add(idx);
    }
    selected = [...chosen].sort((x, y) => x - y).map((i) => servers[i]);
    if (selected.length === 0) console.log('  No valid selections — try again (e.g. "1,3,7" or "all").');
  }

  const picks = selected.filter(isFree);
  const proPicks = selected.filter((s) => !isFree(s));

  // Upsell for any pro picks — never write a guessed config for these.
  if (proPicks.length) {
    console.log('\nPremium servers selected — these need API keys / OAuth / remote setup, so they\'re verified in the Pro pack:');
    proPicks.forEach((s) => {
      console.log(`  -> Verified config for "${s.name}" is in the Pro pack: ${PRO_URL}`);
    });
    console.log('  (The Pro pack also re-verifies every config for 12 months and wires the live-replacement map into the installer.)');
  }

  if (picks.length === 0) {
    console.log('\nNo free servers selected, so nothing to write. The free installer ships the 6 zero-config core servers.');
    rl.close();
    return;
  }

  console.log('\nSelected (free, will install): ' + picks.map((s) => s.name).join(', '));

  // Warn about placeholders the user must edit (paths in args).
  const needsEdit = picks.filter((s) => s.config.env || (s.config.args || []).some((a) => /\/path\/|YOUR_|your-|<.+>/.test(String(a))));
  if (needsEdit.length) {
    console.log('\nHeads up — edit placeholders (directory/repo paths) for:');
    needsEdit.forEach((s) => console.log('  - ' + s.name + ': see configs/SERVERS.md'));
  }

  // 3. Merge.
  const file = CLIENTS[client].file();
  const existing = readExisting(file);
  const { out, added, overwritten } = mergeConfig(existing, picks, client);
  const serialized = JSON.stringify(out, null, 2) + '\n';

  console.log(`\nTarget file: ${file}`);
  if (overwritten.length) console.log('Will OVERWRITE existing entries: ' + overwritten.join(', '));
  if (added.length) console.log('Will ADD: ' + added.join(', '));

  if (DRY_RUN) {
    console.log('\n--- DRY RUN: merged config (not written) ---\n');
    console.log(serialized);
    rl.close();
    return;
  }

  const confirm = await ask('\nWrite this file? (y/N): ');
  if (confirm.toLowerCase() !== 'y' && confirm.toLowerCase() !== 'yes') {
    console.log('Aborted. Nothing written.');
    rl.close();
    return;
  }

  // Backup existing file before writing.
  if (fs.existsSync(file)) {
    const bak = file + '.bak-' + Date.now();
    fs.copyFileSync(file, bak);
    console.log('Backed up your old config to: ' + bak);
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  fs.writeFileSync(file, serialized, 'utf8');
  console.log('\nDone. Wrote ' + picks.length + ' server(s) to ' + file);
  console.log('Next: edit any placeholders, then restart your client (or run /mcp in Claude Code) to load the servers.');
  if (proPicks.length) {
    console.log('\nWant the ' + proPicks.length + ' premium server(s) you picked, verified and ready? ' + PRO_URL);
  }
  rl.close();
}

const entry = CHECK_ONLY ? runCheck() : main();
entry.catch((e) => fail(e.stack || String(e)));
