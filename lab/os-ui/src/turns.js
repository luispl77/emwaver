/* Pure mapping from EMWaver's /api/messages + /api/turns into @kernel/ui-react's Messages, WorkTray, and TurnNote props. */

const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
const VID_EXT = /\.(mp4|webm|mov)$/i;
const ERR_PREFIX = /^Something went wrong:\s*/;

export function isImageFile(f) {
  return Boolean(f && (/^image\//.test(f.mime || f.type || '') || IMG_EXT.test(f.name || f.url || '')));
}

export function isVideoFile(f) {
  return Boolean(f && (/^video\//.test(f.mime || f.type || '') || VID_EXT.test(f.name || f.url || '')));
}

export function fileUrl(f, app, dl = false) {
  if (!f) return '';
  if (f.url) return f.url;
  return `/api/file/${encodeURIComponent(f.id)}?app=${encodeURIComponent(app || '')}${dl ? '&dl=1' : ''}`;
}

export function parseMs(s) {
  const t = Date.parse(s || '');
  return Number.isNaN(t) ? 0 : t;
}

export function sameTurnItem(a, b) {
  return (
    a.kind === b.kind &&
    a.at === b.at &&
    (a.id || '') === (b.id || '') &&
    (a.kind === 'tool' || String(a.text || '').slice(0, 80) === String(b.text || '').slice(0, 80))
  );
}

function anchorOf(text) {
  let best = 0;
  for (const line of String(text || '').split('\n')) {
    if (!/^\[/.test(line)) continue;
    for (const m of line.matchAll(/#(\d+)\]/g)) best = Math.max(best, Number(m[1]));
  }
  return best;
}

function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  try {
    const o = JSON.parse(raw);
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}

function baseName(p) {
  return String(p || '').replace(/\/+$/, '').split('/').pop() || String(p || '');
}

/** Map a kernel tray tool item into a @kernel/ui-react WorkTray step (never exposes raw commands/output/content). */
function toStep(item, index, nextAt, turnEnd, live) {
  const tool = String(item.name || '').toLowerCase();
  const args = parseArgs(item.argsText);
  const running = Boolean(live && item.status === 'running');
  const error = Boolean(item.isError || item.status === 'error');
  const start = parseMs(item.at);
  const end = nextAt || (live ? Date.now() : turnEnd) || start;
  const durationMs = !running && start && end > start ? end - start : 0;

  let text = '';
  if (args.path || args.file_path || args.file) text = baseName(args.path || args.file_path || args.file);
  else if (args.query) text = String(args.query);
  else if (args.url) text = String(args.url);

  const title = item.words || args.description || '';
  return {
    id: item.id || `${tool}-${index}`,
    tool,
    title: title ? String(title).replace(/\s+/g, ' ').trim().slice(0, 160) : '',
    description: args.description ? String(args.description).replace(/\s+/g, ' ').trim().slice(0, 160) : '',
    text,
    running,
    status: running ? 'running' : error ? 'error' : 'done',
    error,
    durationMs,
    at: start,
  };
}

/** Group flat /api/turns items into structured turns with steps and thinking. */
export function groupTurns(items, status) {
  const turns = [];
  let cur = null;
  for (const it of items || []) {
    if (it.kind === 'user') {
      cur = { user: it, items: [] };
      turns.push(cur);
      continue;
    }
    if (cur) cur.items.push(it);
  }
  return turns.map((t, idx) => {
    const isLast = idx === turns.length - 1;
    const live = Boolean(isLast && status === 'running');
    const start = parseMs(t.user.at);
    const tail = t.items.length ? t.items[t.items.length - 1] : t.user;
    const end = parseMs(tail.at) || start;
    const anchor = anchorOf(t.user.text);

    const steps = [];
    let thinking = '';
    for (let k = 0; k < t.items.length; k++) {
      const x = t.items[k];
      if (x.kind === 'thinking') {
        const clean = String(x.text || '').replace(/\[Reasoning redacted\]/g, '').trim();
        if (clean) thinking = clean;
        continue;
      }
      if (x.kind === 'tool' && !/^post$/i.test(x.name || '')) {
        const nx = t.items.slice(k + 1).find((y) => y.at);
        steps.push(toStep(x, k, nx ? parseMs(nx.at) : 0, end, live));
      }
    }
    const durationMs = !live && start && end > start ? end - start : 0;
    return {
      id: `${t.user.at || idx}|${idx}`,
      anchor,
      start,
      end,
      durationMs,
      live,
      state: live ? 'running' : isLast ? status : 'done',
      steps,
      thinking,
    };
  });
}

export function isErrorPost(m) {
  return Boolean(m && m.kind !== 'human' && ERR_PREFIX.test(m.text || ''));
}

export function plainErrorText(raw) {
  const t = String(raw || '').replace(ERR_PREFIX, '');
  if (/budget|allowance|cap_exceeded|spent|quota|insufficient/i.test(t)) return 'The AI allowance for this is used up.';
  if (/rate.?limit|\b429\b|too many requests/i.test(t)) return 'The model is busy right now.';
  if (/overloaded|unavailable|\b5\d\d\b|timed? ?out|timeout|connection|network|ECONN/i.test(t)) return 'The model is not answering right now.';
  if (/context|too long|max.?tokens/i.test(t)) return 'The conversation got too long for the model.';
  return t ? t.slice(0, 220) : 'The answer failed.';
}

/** Collect all unique files across messages in the conversation (newest first). */
export function collectChatFiles(messages, app) {
  const out = [];
  const seen = new Set();
  for (const m of messages || []) {
    for (const f of m.files || []) {
      const id = String(f.id || f.name || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({
        ...f,
        url: fileUrl(f, app, false),
        downloadUrl: fileUrl(f, app, true),
        messageId: m.id,
        at: m.ts,
        from: m.kind === 'human' ? 'You' : 'EMWaver',
      });
    }
  }
  return out.reverse();
}

/** Build the @kernel/ui-react Messages array, live WorkTray props, and TurnNote from raw state. */
export function buildView({
  messages,
  pending,
  turnItems,
  turnStatus,
  turnLine,
  turnElsewhere,
  turnError,
  working,
  stopping,
  sentAt,
  app,
  agentName,
  currentUser,
  traySize,
  onTraySizeChange,
  onStop,
  onRetry,
}) {
  const turns = groupTurns(turnItems, turnStatus);
  const liveTurn = turns.find((t) => t.live) || null;
  const finishedTurns = turns.filter((t) => !t.live && t.steps.length > 0);

  // Pair each finished turn with the first agent message whose id > turn.anchor
  const workByMsgId = new Map();
  for (const t of finishedTurns) {
    const target = (messages || []).find((m) => m.kind !== 'human' && Number(m.id) > t.anchor && !workByMsgId.has(m.id));
    if (target) {
      workByMsgId.set(target.id, {
        steps: t.steps,
        durationMs: t.durationMs,
        thinking: t.thinking,
      });
    }
  }

  const mapped = (messages || []).map((m) => {
    const mine = m.kind === 'human';
    const attachments = (m.files || []).map((f) => ({
      id: f.id,
      name: f.name || 'file',
      type: f.mime || f.type || '',
      size: f.size || 0,
      url: fileUrl(f, app, false),
      downloadUrl: fileUrl(f, app, true),
    }));

    const errPost = isErrorPost(m);
    const work = !mine ? workByMsgId.get(m.id) || null : null;

    return {
      id: m.id,
      role: mine ? 'user' : 'agent',
      mine,
      name: mine ? currentUser?.name || 'You' : agentName || 'EMWaver',
      text: errPost ? `**${plainErrorText(m.text)}**` : m.text || '',
      at: m.ts ? m.ts * 1000 : undefined,
      attachments,
      work,
      ask: m.ask || null,
      _raw: m,
    };
  });

  for (const p of pending || []) {
    mapped.push({
      id: p.id,
      role: 'user',
      mine: true,
      pending: true,
      name: currentUser?.name || 'You',
      text: p.text || '',
      at: p.at,
      attachments: (p.files || []).map((f, i) => ({
        id: `p-${i}`,
        name: f.name || 'file',
        type: f.type || '',
        size: f.size || 0,
        url: f.previewUrl || '',
      })),
    });
  }

  const lastMsg = (messages || [])[messages.length - 1];
  const waitingAfterSend =
    Boolean(sentAt && sentAt.app === app && Date.now() - sentAt.at < 120000) &&
    !(messages || []).some((m) => m.kind !== 'human' && Number(m.id) > Number(sentAt.id || 0));
  const lastIsHuman = Boolean((lastMsg && lastMsg.kind === 'human') || (pending && pending.length > 0));
  const elsewhere = Boolean(turnElsewhere && turnStatus !== 'running' && lastIsHuman);
  const isWorking = Boolean(liveTurn || working || (waitingAfterSend && !elsewhere && turnStatus !== 'interrupted'));

  let startedAt = 0;
  if (liveTurn) {
    const runningStep = [...liveTurn.steps].reverse().find((s) => s.running && s.at);
    startedAt = runningStep?.at || (Number(turnLine?.since) > 0 ? Number(turnLine.since) * 1000 : liveTurn.start);
  } else if (Number(turnLine?.since) > 0) {
    startedAt = Number(turnLine.since) * 1000;
  } else if (sentAt && sentAt.app === app) {
    startedAt = sentAt.at;
  }

  const workTrayProps = {
    working: isWorking,
    docked: true,
    agentName: agentName || 'EMWaver',
    steps: liveTurn ? liveTurn.steps : [],
    thinking: liveTurn ? liveTurn.thinking : '',
    lineState: stopping ? 'stopping' : turnLine?.state || (isWorking ? 'thinking' : ''),
    lineText: stopping ? 'Stopping…' : turnLine?.words || (isWorking ? 'Thinking…' : ''),
    startedAt,
    size: traySize,
    onSizeChange: onTraySizeChange,
    onStop: isWorking && !stopping ? onStop : undefined,
  };

  let turnNote = null;
  if (elsewhere) {
    turnNote = {
      kind: 'busy',
      agentName: agentName || 'EMWaver',
      text: `${agentName || 'EMWaver'} is busy in another app. Your message will be answered next.`,
    };
  } else if (turnStatus === 'interrupted') {
    turnNote = {
      kind: 'failed',
      error: 'The turn was interrupted before finishing.',
      onRetry,
    };
  } else if (turnError && !isWorking) {
    turnNote = {
      kind: 'failed',
      error: plainErrorText(turnError),
      onRetry,
    };
  } else if (lastMsg && isErrorPost(lastMsg) && !isWorking) {
    turnNote = {
      kind: 'failed',
      error: plainErrorText(lastMsg.text),
      onRetry,
    };
  }

  return {
    messages: mapped,
    isWorking,
    workTrayProps,
    turnNote,
  };
}
