// Smoke: npm run verify:artifacts (after package:skill). Uses system tar for npm tgz.
import { readFileSync, readdirSync, mkdtempSync, rmSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { assertReleaseFiles } from './release-boundary.mjs';
import { standalonePublishPlan } from './standalone-skill-package.mjs';
import { pathToFileURL } from 'node:url';
const artifacts = resolve('release-artifacts');
const manifest = JSON.parse(readFileSync(join(artifacts,'release-manifest.json'),'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const walk = (dir, prefix = '') => readdirSync(dir, {withFileTypes:true}).flatMap(e => {
  if (e.isSymbolicLink()) throw new Error('Linked packaged resource');
  return e.isDirectory() ? walk(join(dir,e.name),prefix+e.name+'/') : [prefix+e.name];
}).sort();
function verifyFolder(folder, extras = []) {
  const bytes = readFileSync(join(folder,'scripts/manifest.json'));
  if (sha(bytes) !== manifest.skill_manifest_digest) throw new Error('Skill manifest differs from release');
  const skill = JSON.parse(bytes), names = walk(folder);
  assertReleaseFiles(names);
  if (skill.package_version !== manifest.version || names.filter(n=>n.endsWith('SKILL.md')).length !== 1 || JSON.stringify(names) !== JSON.stringify([...Object.keys(skill.files),'scripts/manifest.json',...extras].sort())) throw new Error('Invalid Skill inventory/version');
  for (const [name,hash] of Object.entries(skill.files)) if (sha(readFileSync(join(folder,name))) !== hash) throw new Error(`Invalid packaged resource: ${name}`);
  return names.length;
}
function crc32(data) {
  let crc=0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit=0;bit<8;bit++) crc=(crc>>>1) ^ (crc&1 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
for (const [name, hash] of Object.entries(manifest.artifact_checksums)) if(createHash('sha256').update(readFileSync(join(artifacts,name))).digest('hex') !== hash) throw new Error(`Artifact changed: ${name}`);
const root = mkdtempSync(join(tmpdir(),'omp 产物 space-'));
try {
  const tarName = manifest.npm_packages.plugin.tarball;
  // Windows tar can misencode Unicode argv paths. Keep the Unicode/space relocation
  // check: Node sets cwd, while tar reads the gzip bytes from stdin using ASCII args.
  execFileSync('tar',['-xzf','-'],{cwd:root,input:readFileSync(join(artifacts,tarName))});
  assertReleaseFiles(walk(join(root,'package')));
  const tarCount=verifyFolder(join(root,'package/skills/oh-my-patent'));
  for (const name of ['package.json','plugin.jsonc']) if(JSON.parse(readFileSync(join(root,'package',name),'utf8')).version !== manifest.version) throw new Error(`Version mismatch: ${name}`);
  const plugin = JSON.parse(readFileSync(join(root, 'package/plugin.jsonc'), 'utf8'));
  for (const [kind, count] of [['agents', 14], ['skills', 6], ['commands', 9]]) {
    if (plugin[kind].length !== count) throw new Error(`Original plugin ${kind} inventory changed`);
    for (const entry of plugin[kind]) readFileSync(join(root, 'package', entry.file));
  }
  // Load the generators from the actual npm archive, not the source checkout.
  const packedImport = name => import(pathToFileURL(join(root, 'package/dist', name)).href);
  const { loadPortableDef } = await packedImport('adapters/loader.js');
  const packedWorkspace = join(root, 'installed plugin 中文 space'); mkdirSync(packedWorkspace);
  const definition = await loadPortableDef({ pluginDir: join(root, 'package'), workspaceDir: packedWorkspace });
  if (definition.agents.find(agent => agent.id === 'patent-init-sentinel')?.role !== 'subagent') throw new Error('Sentinel is not a subagent');
  const checkScripts = [];
  for (const [host, module, exported] of [['claude-code', 'claude', 'ClaudeCodeAdapter'], ['codex', 'codex', 'CodexAdapter'], ['opencode', 'opencode', 'OpenCodeAdapter']]) {
    const Adapter = (await packedImport(`adapters/${module}/index.js`))[exported];
    const generated = await new Adapter().generate(definition, {});
    for (const text of generated.files.values()) if (text.includes('{{PATENT_CHECK_SCRIPT}}')) throw new Error('Unresolved checker prompt');
    const name = `.oh-my-patent/runtime/${host}/check.mjs`;
    const contents = generated.files.get(join('.oh-my-patent', 'runtime', host, 'check.mjs'));
    if (!contents) throw new Error(`Missing installed checker: ${host}`);
    const destination = join(packedWorkspace, name); mkdirSync(join(destination, '..'), { recursive: true }); writeFileSync(destination, contents);
    checkScripts.push([host, destination]);
  }
  const script = join(root,'package/skills/oh-my-patent/scripts/runtime.mjs');
  const doctor = JSON.parse(execFileSync(process.execPath,[script,'--doctor'],{cwd:root,encoding:'utf8'}));
  if(!doctor.ok) throw new Error('Packed runtime doctor failed');
  const project = join(root,'project');
  const request={interface_version:1,operation:'project.create',project,operation_id:'packed-create',expected:{revision:null},params:{topic:'Synthetic packed fixture',topic_slug:'packed'}};
  const result=spawnSync(process.execPath,[script],{cwd:root,input:JSON.stringify(request),encoding:'utf8'});
  if(result.status !== 0 || !JSON.parse(result.stdout).ok) throw new Error(`Packed runtime failed: ${result.stdout} ${result.stderr}`);
  // Decode our stored ZIP independently of the package builder and compare every resource.
  const zipName=Object.keys(manifest.artifact_checksums).find(n=>n.endsWith('.zip'));
  const zip=readFileSync(join(artifacts,zipName)); let cursor=0, count=0;
  const entries=new Map();
  while(cursor+30<=zip.length && zip.readUInt32LE(cursor)===0x04034b50) {
    if(zip.readUInt16LE(cursor+8)!==0 || zip.readUInt16LE(cursor+6)!==0x800) throw new Error('Unexpected ZIP encoding');
    const size=zip.readUInt32LE(cursor+18), length=zip.readUInt16LE(cursor+26), extra=zip.readUInt16LE(cursor+28);
    const name=zip.subarray(cursor+30,cursor+30+length).toString('utf8');
    if(!/^oh-my-patent\/[a-zA-Z0-9_./-]+$/.test(name) || name.split('/').some(p=>!p||p==='.'||p==='..') || entries.has(name)) throw new Error('Unsafe/duplicate ZIP entry');
    const start=cursor+30+length+extra, data=zip.subarray(start,start+size);
    if(start+size>zip.length || zip.readUInt32LE(cursor+22)!==size || crc32(data)!==zip.readUInt32LE(cursor+14)) throw new Error('Truncated ZIP or CRC mismatch');
    entries.set(name,{offset:cursor,size,crc:zip.readUInt32LE(cursor+14)});
    const relative=name.slice('oh-my-patent/'.length);
    if(!data.equals(readFileSync(join(root,'package/skills/oh-my-patent',relative)))) throw new Error(`ZIP/tar mismatch: ${relative}`);
    const file=join(root,'zip',name); mkdirSync(resolve(file,'..'),{recursive:true}); writeFileSync(file,data);
    cursor=start+size; count++;
  }
  const centralStart=cursor, seen=new Set();
  while(cursor+46<=zip.length && zip.readUInt32LE(cursor)===0x02014b50) {
    const length=zip.readUInt16LE(cursor+28), extra=zip.readUInt16LE(cursor+30), comment=zip.readUInt16LE(cursor+32);
    const name=zip.subarray(cursor+46,cursor+46+length).toString('utf8'), entry=entries.get(name);
    if(!entry||seen.has(name)||zip.readUInt32LE(cursor+42)!==entry.offset||zip.readUInt32LE(cursor+20)!==entry.size||zip.readUInt32LE(cursor+24)!==entry.size||zip.readUInt32LE(cursor+16)!==entry.crc||zip.readUInt16LE(cursor+10)!==0) throw new Error('ZIP central directory mismatch');
    seen.add(name); cursor+=46+length+extra+comment;
  }
  if(cursor+22!==zip.length||zip.readUInt32LE(cursor)!==0x06054b50||zip.readUInt16LE(cursor+8)!==count||zip.readUInt16LE(cursor+10)!==count||seen.size!==count||zip.readUInt32LE(cursor+12)!==cursor-centralStart||zip.readUInt32LE(cursor+16)!==centralStart||zip.readUInt16LE(cursor+20)!==0) throw new Error('Invalid ZIP end record');
  if(verifyFolder(join(root,'zip/oh-my-patent'))!==tarCount||count!==tarCount) throw new Error('ZIP/tarball inventory mismatch');
  const zippedScript=join(root,'zip/oh-my-patent/scripts/runtime.mjs');
  if(!JSON.parse(execFileSync(process.execPath,[zippedScript,'--doctor'],{cwd:root,encoding:'utf8'})).ok) throw new Error('ZIP runtime failed');
  const zipCreate=spawnSync(process.execPath,[zippedScript],{cwd:root,input:JSON.stringify({...request,project:join(root,'zip-project')}),encoding:'utf8'});
  if(zipCreate.status!==0||!JSON.parse(zipCreate.stdout).ok) throw new Error('ZIP project creation failed');
  const standaloneRoot = join(root, 'standalone'); mkdirSync(standaloneRoot);
  const standalone = manifest.npm_packages.skill;
  execFileSync('tar', ['-xzf', '-'], { cwd: standaloneRoot, input: readFileSync(join(artifacts, standalone.tarball)) });
  const standaloneFolder = join(standaloneRoot, 'package');
  const standaloneCount = verifyFolder(standaloneFolder, ['package.json', 'README.md']);
  const metadata = JSON.parse(readFileSync(join(standaloneFolder, 'package.json'), 'utf8'));
  if (metadata.name !== standalone.name || metadata.version !== manifest.version || metadata.name === plugin.name || metadata.engines.node !== '>=22' || Object.keys(metadata.dependencies ?? {}).length || Object.keys(metadata.scripts ?? {}).length) throw new Error('Invalid standalone npm metadata');
  const originalSkill = join(root, 'package/skills/oh-my-patent');
  for (const name of walk(originalSkill)) if (!readFileSync(join(originalSkill, name)).equals(readFileSync(join(standaloneFolder, name)))) throw new Error(`Standalone/plugin Skill mismatch: ${name}`);
  const standaloneScript = join(standaloneFolder, 'scripts/runtime.mjs');
  if (!JSON.parse(execFileSync(process.execPath, [standaloneScript, '--doctor'], { cwd: standaloneRoot, encoding: 'utf8' })).ok) throw new Error('Standalone runtime doctor failed');
  const standaloneCreate = spawnSync(process.execPath, [standaloneScript], { cwd: standaloneRoot, input: JSON.stringify({ ...request, project: join(root, 'standalone-project') }), encoding: 'utf8' });
  if (standaloneCreate.status !== 0 || !JSON.parse(standaloneCreate.stdout).ok) throw new Error('Standalone runtime project creation failed');
  // Verify the Skill tarball/dist-tag selection and stable host gate for every version.
  standalonePublishPlan(resolve('.'), artifacts, process.env.GITHUB_SHA);
  // Simulate a vanished npm/npx package location; the installed scripts must stand alone.
  renameSync(join(root, 'package'), join(root, 'removed package cache'));
  for (const [host, script] of checkScripts) {
    const checked = spawnSync(process.execPath, [script, '--json'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: '' } });
    if (checked.status !== 0) throw new Error(`Installed ${host} checker failed: ${checked.stdout} ${checked.stderr}`);
    const report = JSON.parse(checked.stdout);
    if (report.workspaceDir !== packedWorkspace || report.mcpVerification !== 'configuration_only' || report.ready !== false || !report.timestamp) throw new Error(`Incorrect installed ${host} report`);
    const runtime = spawnSync(process.execPath, [script, '--runtime', '--doctor'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: '' } });
    if (runtime.status !== 0 || !JSON.parse(runtime.stdout).ok) throw new Error(`Installed ${host} shared runtime failed`);
    const project = `projects/${host}-figure-fixture`;
    const invoke = request => {
      const result = spawnSync(process.execPath, [script, '--runtime'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: '' }, input: JSON.stringify({ interface_version: 1, project, ...request }) });
      if (result.status !== 0 || !JSON.parse(result.stdout).ok) throw new Error(`Packed ${host} figure runtime failed: ${result.stdout}`);
      return JSON.parse(result.stdout).data;
    };
    invoke({ operation: 'project.create', operation_id: 'create', expected: { revision: null }, params: { topic: 'Synthetic archive fixture', topic_slug: 'fixture' } });
    const projectRoot = join(packedWorkspace, project);
    const specPath = 'figures/fig1/figure-spec.json';
    mkdirSync(join(projectRoot, 'figures/fig1'), { recursive: true });
    writeFileSync(join(projectRoot, specPath), readFileSync(join(root, 'removed package cache/skills/oh-my-patent/assets/figure-spec.example.json')));
    const capabilities = JSON.parse(readFileSync(join(root, 'removed package cache/skills/oh-my-patent/assets/figure-capabilities.example.json'), 'utf8'));
    capabilities.host = host; capabilities.session_id = 'synthetic-archive-fixture'; capabilities.observed_at = new Date().toISOString();
    capabilities.backends.svg = { status: 'available', tool: 'synthetic-file-tool', evidence: 'Synthetic archive test; no real model invocation', execution: 'local' };
    writeFileSync(join(projectRoot, '.patent/figure-capabilities.json'), JSON.stringify(capabilities));
    if (invoke({ operation: 'figure.plan', params: { spec_path: specPath } }).default_backend !== 'svg') throw new Error(`Packed ${host} figure plan failed`);
    const state = readFileSync(join(projectRoot, '.patent/state.json'), 'utf8');
    const inputs = ['MAIN.md', '.patent/config.json', '.patent/figure-capabilities.json', specPath];
    const choice = invoke({ operation: 'figure.select', operation_id: 'select', params: { spec_path: specPath, mode: 'default' },
      expected: { revision: JSON.parse(state).revision, state_digest: sha(state), inputs: Object.fromEntries(inputs.map(path => [path, sha(readFileSync(join(projectRoot, path)))])) } });
    if (choice.result.backend !== 'svg' || choice.result.source !== 'immediate_default') throw new Error(`Packed ${host} default selection failed`);
  }
  console.log(JSON.stringify({ok:true,version:manifest.version,zip_entries:count,tarball:tarName,skill_tarball:standalone.tarball,skill_npm_files:standaloneCount,zip:zipName,node:process.versions.node,installed_check_hosts:checkScripts.map(([host]) => host)}));
} finally { rmSync(root,{recursive:true,force:true}); }
