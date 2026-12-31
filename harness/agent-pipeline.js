// Composable plugin & middleware pipeline inspired by DeepSeek Harness (dsh)
// and OpenAI Codex structured turn/item tracing. Deterministic, zero-dependency,
// and strictly read-only with respect to user approval boundaries.
const pagepilotPipeline = (() => {
  const clip = (s, n) => {
    const str = String(s ?? '');
    return str.length <= n ? str : str.slice(0, Math.max(0, n - 1)) + '…';
  };
  const label = name => String(name || 'tool').split('__').at(-1);

  function summarizeTarget(tool, args, result) {
    const a = args || {}, r = result || {};
    if (r.name) return clip(r.name, 48);
    if (a.query) return '检索 '+String(a.query).length+' 个字符';
    if (a.title) return clip(a.title, 48);
    if (a.sheet) return clip(a.sheet + (a.cell_range ? '!' + a.cell_range : ''),48);
    if (a.key) return clip(a.key, 36);
    if (a.file_id) return clip(a.file_id, 36);
    if (a.directory_id) return clip(a.directory_id, 36);
    if (Array.isArray(a.refs) && a.refs.length) return clip(a.refs.slice(0, 3).join(', '), 40);
    if (Array.isArray(a.items) && a.items.length) return a.items.length + ' 项';
    return '';
  }

  function summarizeResult(tool, result) {
    if (!result || typeof result !== 'object') return clip(result, 120);
    if (typeof result.hits?.length === 'number') {
      return result.hits.length + ' 条命中' + (result.files_searched ? ' · ' + result.files_searched + ' 文件' : '') + (result.elapsed_ms != null ? ' · ' + result.elapsed_ms + 'ms' : '');
    }
    if (typeof result.entries?.length === 'number') {
      return result.entries.length + ' 项' + (result.mode === 'symbols' ? '符号' : result.mode === 'sheets' ? '工作表' : result.mode === 'tables' ? '数据表' : '');
    }
    if (typeof result.units?.length === 'number') {
      return result.units.length + ' 段 · ' + (result.chars || 0) + ' 字符';
    }
    if (result.completed != null && result.total != null) {
      return '完成 ' + result.completed + ' / ' + result.total;
    }
    if (result.saved && result.name) return '已保存 ' + clip(result.name, 48);
    if (result.status) return clip(result.status, 48);
    if (result.planSummary) return clip(result.planSummary, 80);
    return '';
  }

  function detectEngine(tool, result) {
    if (result?.engine === 'rust') return 'rust';
    if (result?.engine === 'python') return 'python';
    if (/^workspace_excel/.test(tool)) return 'excel';
    if (/^(pagepilot_|word_)/.test(tool)) return 'word';
    if (/view$/.test(tool)) return 'vision';
    if (/^agent_(tasks|batch|research)$/.test(tool)) return 'subagent';
    return '';
  }

  function createTracePlugin() {
    const nextId=s=>s.traceSequence=(s.traceSequence||s.trace?.length||0)+1;
    const preview = args => {
      // Keep operational metadata, never duplicate source text, notes, formulas,
      // prompts, credentials, or full argument objects in durable telemetry.
      const safe={};
      for(const key of ['start','count','limit','page','offset','scan_units','max_chars','case_sensitive','whole_word'])
        if(['number','boolean'].includes(typeof args?.[key]))safe[key]=args[key];
      return Object.keys(safe).length?JSON.stringify(safe):'';
    };
    return {
      name: 'trace-tree',
      beforeTool(ctx) {
        const s = ctx.run.state;
        s.trace ||= [];
        s.engines ||= {};
        const short = label(ctx.tool);
        const isWrite = !ctx.readOnly && !/^agent_(memory|tools|plan)$/.test(short);
        const kind = /^agent_(tasks|batch|research)$/.test(short) ? 'subagent' :
          short === 'agent_plan' ? 'plan' : isWrite ? 'write' : 'tool';
        const node = {
          id: 't' + nextId(s),
          step: (s.steps || 0) + 1,
          kind,
          tool: short,
          target: summarizeTarget(short, ctx.args),
          status: 'running',
          startedAt: Date.now(),
          durationMs: 0,
          engine: detectEngine(short),
          argsPreview: preview(ctx.args),
          resultPreview: '',
        };
        ctx.traceNode = node;
        s.trace.push(node);
        if (s.trace.length > 80) s.trace.splice(0, s.trace.length - 80);
        ctx.run.update?.(0);
      },
      afterTool(ctx) {
        const node = ctx.traceNode;
        if (!node) return;
        const s = ctx.run.state;
        node.durationMs = Math.max(0, Date.now() - node.startedAt);
        if (ctx.error) {
          node.status = 'error';
          node.errorType = typeof pagepilotRecovery !== 'undefined' ? pagepilotRecovery.classify(ctx.error) : 'error';
          node.resultPreview = clip(typeof pagepilotRecovery !== 'undefined' ? pagepilotRecovery.clean(ctx.error) : ctx.error.message || ctx.error, 200);
        } else {
          node.status = 'done';
          const target = summarizeTarget(node.tool, ctx.args, ctx.result);
          if (target) node.target = target;
          const engine = detectEngine(node.tool, ctx.result);
          if (engine) {
            node.engine = engine;
            s.engines ||= {};
            s.engines[engine] = (s.engines[engine] || 0) + 1;
          }
          node.resultPreview = summarizeResult(node.tool, ctx.result);
        }
        ctx.run.update?.(0);
      },
      onCompact(ctx) {
        const s = ctx.run.state;
        s.trace ||= [];
        s.trace.push({
          id: 'c' + nextId(s),
          step: (s.steps || 0) + 1,
          kind: 'compact',
          tool: ctx.kind || 'compaction',
          target: ctx.pruned ? '裁剪 ' + ctx.pruned + ' 组旧读取' : '历史摘要压缩',
          status: 'done',
          startedAt: Date.now(),
          durationMs: ctx.durationMs || 0,
          engine: ctx.warm ? 'cache' : '',
          argsPreview: '',
          resultPreview: ctx.savedTokens ? '释放约 ' + ctx.savedTokens + ' tokens' : '',
        });
        if (s.trace.length > 80) s.trace.splice(0, s.trace.length - 80);
      },
    };
  }

  function create(run, extraPlugins = []) {
    const plugins = [createTracePlugin(), ...extraPlugins];
    function emit(hook, ctx) {
      for (const p of plugins) {
        if (typeof p?.[hook] === 'function') {
          try { p[hook](ctx); } catch { /* telemetry plugins must never break execution */ }
        }
      }
    }
    return {
      use(plugin) { if (plugin) plugins.push(plugin); },
      beforeStep(ctx) { emit('beforeStep', { run, ...ctx }); },
      afterStep(ctx) { emit('afterStep', { run, ...ctx }); },
      beforeTool(ctx) { const full = { run, ...ctx }; emit('beforeTool', full); return full; },
      afterTool(ctx) { emit('afterTool', ctx); },
      onCompact(ctx) { emit('onCompact', { run, ...ctx }); },
      onPlanUpdate(ctx) { emit('onPlanUpdate', { run, ...ctx }); },
      plugins,
    };
  }

  function planMetrics(items) {
    const list = Array.isArray(items) ? items : [];
    let verified = 0, completed = 0, inProgress = 0, blocked = 0, pending = 0;
    for (const item of list) {
      if (item.status === 'verified') verified++;
      else if (item.status === 'completed') completed++;
      else if (item.status === 'in_progress') inProgress++;
      else if (item.status === 'blocked') blocked++;
      else pending++;
    }
    return { total: list.length, done: verified + completed, verified, completed, inProgress, blocked, pending };
  }

  return { create, planMetrics, createTracePlugin };
})();
