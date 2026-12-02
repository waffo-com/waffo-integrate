#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const os = require('os');

// Auto-discover Markdown resources; explicitly include the verifier's runtime metadata.
const SKILL_DIRS = ['references', 'docs'];
const SKILL_REQUIRED_FILES = ['SKILL.md', 'package.json', 'references/sdk-acceptance-coverage.json'];
// Executable enforcement shipped alongside the instructions (see docs/enforcement.md).
const SKILL_BIN_FILES = ['bin/waffo-verify.js', 'bin/waffo-claude-hook.js'];

function discoverSkillFiles(srcDir) {
  for (const file of SKILL_REQUIRED_FILES) {
    if (!fs.existsSync(path.join(srcDir, file))) {
      throw new Error(`Missing required skill file: ${file}`);
    }
  }
  const files = [...SKILL_REQUIRED_FILES];
  for (const dir of SKILL_DIRS) {
    const dirPath = path.join(srcDir, dir);
    if (!fs.existsSync(dirPath)) continue;
    for (const file of fs.readdirSync(dirPath)) {
      if (file.endsWith('.md')) files.push(path.join(dir, file));
    }
  }
  for (const binFile of SKILL_BIN_FILES) {
    if (fs.existsSync(path.join(srcDir, binFile))) files.push(binFile);
  }
  return files;
}

const TARGET_GROUPS = {
  codex: [
    path.join(os.homedir(), '.agents', 'skills', 'waffo-integrate'),
    path.join(os.homedir(), '.codex', 'skills', 'waffo-integrate'),
    path.join(os.homedir(), '.Codex', 'skills', 'waffo-integrate')
  ],
  claude: [
    path.join(os.homedir(), '.claude', 'skills', 'waffo-integrate')
  ],
  cursor: [
    path.join(process.cwd(), '.cursor', 'skills', 'waffo-integrate')
  ]
};

function getTargetDirs(target) {
  const candidates = TARGET_GROUPS[target] || [];
  const existing = candidates.filter((candidate) => fs.existsSync(path.dirname(candidate)));
  if (existing.length > 0) {
    return existing;
  }

  if (target === 'codex') {
    return [TARGET_GROUPS.codex[0]];
  }

  return candidates.slice(0, 1);
}

function copySkillFiles(targetDir, label) {
  const srcDir = path.resolve(__dirname, '..');
  let copied = 0;

  const skillFiles = discoverSkillFiles(srcDir);
  for (const file of skillFiles) {
    const src = path.join(srcDir, file);
    const dest = path.join(targetDir, file);

    if (!fs.existsSync(src)) {
      console.warn(`  skip: ${file} (not found)`);
      continue;
    }

    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    copied++;
  }

  console.log(`  ${label}: installed ${copied} files -> ${targetDir}`);
}

function detect() {
  const targets = [];
  const args = process.argv.slice(2);

  if (args.includes('--codex') || args.includes('--agents')) targets.push('codex');
  if (args.includes('--claude')) targets.push('claude');
  if (args.includes('--cursor')) targets.push('cursor');

  if (targets.length > 0) return targets;

  // Auto-detect
  const codexDir = path.join(os.homedir(), '.agents');
  const codexHomeDir = path.join(os.homedir(), '.codex');
  const codexLegacyDir = path.join(os.homedir(), '.Codex');
  const claudeDir = path.join(os.homedir(), '.claude');
  const cursorDir = path.join(process.cwd(), '.cursor');

  if (fs.existsSync(codexDir) || fs.existsSync(codexHomeDir) || fs.existsSync(codexLegacyDir)) {
    targets.push('codex');
  }
  if (fs.existsSync(claudeDir)) targets.push('claude');
  if (fs.existsSync(cursorDir)) targets.push('cursor');

  if (targets.length === 0) {
    targets.push('codex');
  }

  return targets;
}

function main() {
  console.log('waffo-integrate: installing skill...\n');

  const targets = detect();

  for (const target of targets) {
    const dirs = getTargetDirs(target);
    const label = target === 'cursor'
      ? 'Cursor'
      : target === 'claude'
        ? 'Claude Code'
        : 'Codex';
    for (const dir of dirs) {
      copySkillFiles(dir, label);
    }
  }

  console.log('\nDone! Usage:');
  if (targets.includes('codex')) {
    console.log('  Codex: say "integrate waffo" or "接入waffo" to trigger the skill');
  }
  if (targets.includes('claude')) {
    console.log('  Claude Code: say "integrate waffo" or "接入waffo" to trigger the skill');
    console.log('  Claude Code report hook: merge the opt-in settings from docs/enforcement.md');
  }
  if (targets.includes('cursor')) {
    console.log('  Cursor: add to .cursorrules:');
    console.log('    When integrating Waffo SDK, read .cursor/skills/waffo-integrate/SKILL.md');
  }
}

main();
