'use strict';
// Verification for v0.6.0 SOTA Agent Harness upgrades:
// - Composable plugin pipeline & hierarchical execution trace tree (agent-pipeline.js)
// - Structured milestone DAG planning & verification gate (agent_plan + agent-recovery.js)
// - Pre-compaction stale read micro-pruning & O(K) checkpointing (agent-context.js)
// - workspace_grep integration with G-ref resolution (agent-tools.js)
// - Extended format allowlist & extensionless file support (workspace-main.cjs)
const fs = require('node:fs');
const os = require('node:os');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');

const workspace = 'w_sota', session = 's_sota', doc = { id: 'doc1', path: 'C:\\qa\\spec.docx' };
let saved;
const api = {
  workers: async () => 3,
  context: async () => ({ workspace_id: workspace }),
  task: async () => structuredClone(saved),
  verifyTask: async () => [],
  checkpoint: async (s, w, v) => { saved = structuredClone(v); },
};
const z = new Proxy({}, { get: () => () => z });
const ctx = vm.createContext({
  AbortController, setTimeout, clearTimeout,
  window: { pagepilotFiles: api, pagepilot: { context: async () => doc }, dispatchEvent: () => {} },
  pagepilotContexts: new Map(),
  pagepilotReadOnly: new Set(['pagepilot_context', 'pagepilot_objects']),
  crypto, CustomEvent, TextEncoder,
  estimateTokens: s => Math.ceil(s.length / 2.4),
  asSchema: () => ({ jsonSchema: { type: 'object' } }),
  z$P: z,
  getProviderModelContextWindowSync: () => 16384,
});
const modules = require('../chatbox/agent-source.cjs').bundle();
vm.runInContext(
  modules + '\nglobalThis.lib={agent:pagepilotAgent,context:pagepilotContextBudget,pipeline:pagepilotPipeline,tools:pagepilotAgentTools,recovery:pagepilotRecovery};',
  ctx,
);
const { agent, pipeline } = ctx.lib;
const text = (role, t) => ({ role, content: [{ type: 'text', text: t }] });
const usr = (id, content) => ({ id, role: 'user', pagepilotWorkspace: { workspace_id: workspace }, contentParts: [{ type: 'text', text: content }] });
const ws = 'mcp__pagepilot_workspace__';
function model(chatStream) { return { modelId: 'test-sota', isSupportToolUse: () => true, isSupportVision: () => true, isSupportSystemMessage: () => true, chatStream }; }
function step(o, response, reason = 'tool-calls', textOut = '') {
  o.pagepilotStep({ text: textOut, response: { messages: response }, finishReason: reason, usage: { inputTokens: 400, outputTokens: 80 } });
  return { type: 'finish', finishReason: reason, totalUsage: { inputTokens: 400, outputTokens: 80 } };
}
async function collect(x) { const out = []; for await (const c of x) out.push(c); return out; }

async function testPlanVerificationGateAndTrace() {
  let turn = 0;
  let grepCalledWith = null;
  const tools = {
    [ws + 'workspace_list']: {
      execute: async () => ({
        entries: [{ id: 'src1:code', name: 'src', kind: 'folder', supported: true }],
        engine: 'rust',
      }),
    },
    [ws + 'workspace_grep']: {
      execute: async args => {
        grepCalledWith = args;
        return {
          hits: [{ file_id: 'src1:a', revision: 'rev-a', name: 'app.py', location: 'line 12', snippet: 'def run():' }],
          files_searched: 24,
          files_matched: 1,
          elapsed_ms: 4,
          engine: 'rust',
        };
      },
    },
  };
  const m = model(async function* (input, o) {
    turn++;
    if (turn === 1) {
      // List workspace to register G1 folder
      const listRes = await o.tools[ws + 'workspace_list'].execute({});
      assert.equal(listRes.entries[0].directory_id, 'G1');
      // Create a 2-step DAG plan via agent_plan
      const planRes = await o.tools.agent_plan.execute({
        action: 'set',
        goal: 'Audit codebase',
        items: [
          { id: 'scan', title: 'Scan source via grep', status: 'in_progress' },
          { id: 'verify', title: 'Verify findings', status: 'pending', depends_on: ['scan'] },
        ],
      });
      assert.equal(planRes.metrics.total, 2);
      // Verify cycle detection rejects circular DAG
      await assert.rejects(() => o.tools.agent_plan.execute({
        action: 'set',
        items: [
          { id: 'a', title: 'A', status: 'pending', depends_on: ['b'] },
          { id: 'b', title: 'B', status: 'pending', depends_on: ['a'] },
        ],
      }), /循环依赖/);
      const plan = () => o.tools.agent_memory.execute({key:'plan'});
      const initial = JSON.stringify(await plan());
      for (const items of [
        [{id:'scan',status:'completed',depends_on:['verify']}],
        [{id:'scan',status:'completed',depends_on:['ghost']}],
        [{id:'scan',status:'verified'}],
        [{id:'verify',status:'verified',evidence:'too early'}],
        [{id:'scan',status:'blocked',evidence:'   '}],
        [{id:'scan',status:'pending'},{id:'scan',status:'completed'}]
      ]) {
        await assert.rejects(o.tools.agent_plan.execute({action:'update',items}));
        assert.equal(JSON.stringify(await plan()),initial,'failed patch changed the checkpoint');
      }
      yield step(o, [
        { role: 'assistant', content: [{ type: 'tool-call', toolName: 'agent_plan', toolCallId: 'c1', input: { action: 'set' } }] },
        { role: 'tool', content: [{ type: 'tool-result', toolName: 'agent_plan', toolCallId: 'c1', output: { type: 'json', value: planRes } }] },
      ]);
      return;
    }
    if (turn === 2) {
      // Run workspace_grep using G1 directory alias -> should resolve to 'src1:code'
      const g = await o.tools[ws + 'workspace_grep'].execute({ query: 'def run', directory_id: 'G1' });
      assert.equal(grepCalledWith.directory_id, 'src1:code');
      assert.equal(g.engine, 'rust');
      assert.equal(g.hits[0].file_id,'F1');
      yield step(o, [
        { role: 'assistant', content: [{ type: 'tool-call', toolName: ws + 'workspace_grep', toolCallId: 'c2', input: { query: 'def run', directory_id: 'G1' } }] },
        { role: 'tool', content: [{ type: 'tool-result', toolName: ws + 'workspace_grep', toolCallId: 'c2', output: { type: 'json', value: g } }] },
      ]);
      return;
    }
    if (turn === 3) {
      // Model tries to finish prematurely while plan milestones are still open!
      yield { type: 'text-delta', text: 'Premature conclusion' };
      yield step(o, [text('assistant', 'Premature conclusion')], 'stop');
      return;
    }
    if (turn === 4) {
      // Autonomous verification gate must have redirected the model!
      const promptStr = JSON.stringify(input);
      assert(promptStr.includes('planned milestone(s) still open'), 'Expected plan verification redirect');
      // Update milestones to verified
      const upd = await o.tools.agent_plan.execute({
        action: 'verify',
        items: [
          { id: 'scan', status: 'verified', evidence: '24 files searched via Rust grep' },
          { id: 'verify', status: 'verified', evidence: 'Confirmed def run() at app.py:12' },
        ],
      });
      assert.equal(upd.metrics.verified, 2);
      const memPlan = await o.tools.agent_memory.execute({ key: 'plan' });
      assert.equal(memPlan.metrics.verified, 2);
      const memTrace = await o.tools.agent_memory.execute({ key: 'trace' });
      assert(memTrace.total >= 3);
      assert(memTrace.engines.rust >= 2);
      yield step(o, [
        { role: 'assistant', content: [{ type: 'tool-call', toolName: 'agent_plan', toolCallId: 'c4', input: { action: 'verify' } }] },
        { role: 'tool', content: [{ type: 'tool-result', toolName: 'agent_plan', toolCallId: 'c4', output: { type: 'json', value: upd } }] },
      ]);
      return;
    }
    yield { type: 'text-delta', text: 'Verified final answer.' };
    yield step(o, [text('assistant', 'Verified final answer.')], 'stop');
  });

  const messages = [{ role: 'system', content: 'SYS' }, text('user', 'Audit the repository')];
  const config = { session, answer: 'ans1', global: {}, settings: {}, history: [usr('u1', 'Audit the repository')] };
  await collect(agent.stream(m, messages, { sessionId: session, tools, signal: new AbortController().signal }, config));

  assert.equal(turn, 5, 'Expected autonomous verification redirect before clean finish');
  assert.equal(saved.status, 'done');
  assert.equal(saved.planItems.length, 2);
  assert.equal(pipeline.planMetrics(saved.planItems).verified, 2);
  assert(saved.trace.some(t => t.tool === 'workspace_grep' && t.engine === 'rust' && t.status === 'done'));
  assert(saved.meter.breakdown && saved.meter.breakdown.window === 16384);
  console.log('PASS agent_plan DAG + cycle guard + autonomous verification gate + workspace_grep G1 resolution + DSH trace tree');
}

async function testPreCompactionMicroPruning() {
  let summaries = 0;
  let round = 0;
  const m = model(async function* (input, o) {
    if (!o.tools) {
      summaries++;
      yield { type: 'text-delta', text: 'compact summary' };
      yield step(o, [], 'stop');
      return;
    }
    round++;
    if (round <= 6) {
      // Emit bulky read-only workspace_read outputs (~3200 chars each)
      const bulky = { file_id: 'F' + round, units: [{ location: 'line 1', text: ('code_line_' + round + '_').repeat(200) }] };
      yield step(o, [
        { role: 'assistant', content: [{ type: 'tool-call', toolName: ws + 'workspace_read', toolCallId: 'r' + round, input: { file_id: 'F' + round } }] },
        { role: 'tool', content: [{ type: 'tool-result', toolName: ws + 'workspace_read', toolCallId: 'r' + round, output: { type: 'json', value: bulky } }] },
      ]);
      return;
    }
    yield { type: 'text-delta', text: 'Done after micro-pruning' };
    yield step(o, [text('assistant', 'Done after micro-pruning')], 'stop');
  });

  const messages = [{ role: 'system', content: 'SYS' }, text('user', 'Inspect 6 code files')];
  const config = { session: 's_prune', answer: 'a_prune', windowSize: 8192, global: {}, settings: {}, history: [usr('u_p', 'Inspect 6 code files')] };
  await collect(agent.stream(m, messages, { sessionId: 's_prune', tools: {}, signal: new AbortController().signal }, config));
  assert(saved.pruned >= 3, 'Expected pre-compaction micro-pruning of bulky stale reads');
  assert(saved.trace.some(t => t.tool === 'micro-prune'), 'Expected micro-prune trace event');
  assert(summaries <= 1, 'Micro-pruning should sharply reduce LLM summary calls (got ' + summaries + ')');
  console.log('PASS pre-compaction stale read micro-pruning (' + saved.pruned + ' pruned, ' + summaries + ' LLM summary calls)');
}

function testWorkspaceMainExtendedFormats() {
  const { WorkspaceStore } = require('../chatbox/workspace-main.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-wsmain-'));
  try {
    const store = new WorkspaceStore(path.join(tmp, 'ws'), path.join(__dirname, '..'));
    const sampleDir = path.join(tmp, 'samples');
    fs.mkdirSync(sampleDir);
    const files = ['main.rs', 'app.ts', 'query.sql', 'mail.eml', 'event.ics', 'sub.srt', 'data.sqlite', 'Dockerfile', 'Makefile'];
    const paths = files.map(name => {
      const p = path.join(sampleDir, name);
      fs.writeFileSync(p, 'sample content\n');
      return p;
    });
    const res = store.add('chat-1', paths);
    assert.equal(res.errors.length, 0, JSON.stringify(res.errors));
    assert.equal(res.added.length, files.length);
    // Reject unsupported binary executables
    const bad = path.join(sampleDir, 'program.exe');
    fs.writeFileSync(bad, 'MZ');
    const rej = store.add('chat-1', [bad]);
    assert.equal(rej.errors.length, 1);
    console.log('PASS workspace-main.cjs extended format & extensionless file allowlist');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

(async () => {
  await testPlanVerificationGateAndTrace();
  await testPreCompactionMicroPruning();
  testWorkspaceMainExtendedFormats();
})();
