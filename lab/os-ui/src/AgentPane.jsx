/* EMWaver's workspace agent chat built on @kernel/ui-react (<AgentUI>, <Messages>, <WorkTray>, <Composer>, <Modal>). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgentUI, answerText, defaultDraftStore, pastedName } from '@kernel/ui-react';
import { FileViewerModal } from './FileViewerModal.jsx';
import { buildView, collectChatFiles, sameTurnItem } from './turns.js';

const MAX_FILES = 20;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const TRAY_SIZE_KEY = 'emw.tray.size';

const FOLDER_ICON = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.2h7.5A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />
  </svg>
);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readTraySize() {
  try {
    const v = localStorage.getItem(TRAY_SIZE_KEY);
    return v === 'line' ? 'line' : 'full';
  } catch {
    return 'full';
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result || '');
      const i = s.indexOf(',');
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    r.onerror = () => reject(r.error || new Error('Could not read file'));
    r.readAsDataURL(file);
  });
}

const PERSONAL_QUICK_ACTIONS = [
  { label: 'Download Gerbers', prompt: 'Where can I download the EMWaver Gerbers, BOM, pick-and-place, schematic, and case files?' },
  { label: 'Order on JLCPCB', prompt: 'How do I order the EMWaver board on JLCPCB with the Gerbers, BOM, and pick-and-place files?' },
  { label: 'What EMWaver does', prompt: 'What does EMWaver do, and which boards does it support?' },
  { label: 'How it works', prompt: 'How does EMWaver compile and flash firmware straight from the browser?' },
  { label: 'Connect & flash', prompt: 'How do I connect a board or update firmware on EMWaver?' },
  { label: 'Open source & links', prompt: 'Where can I find the GitHub repo, Discord, Desktop app, and pricing?' },
];

export function AgentPane({
  app,
  appTitle,
  signedIn,
  me,
  agentName = 'EMWaver',
  onAgentMessage,
  onAuthError,
  onPlanError,
}) {
  const [messages, setMessages] = useState([]);
  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [working, setWorking] = useState(false);
  const [stopping, setStopping] = useState(false);

  const [turnItems, setTurnItems] = useState([]);
  const [turnStatus, setTurnStatus] = useState('idle');
  const [turnLine, setTurnLine] = useState(null);
  const [turnElsewhere, setTurnElsewhere] = useState(false);
  const [turnError, setTurnError] = useState('');
  const [liveAnswer, setLiveAnswer] = useState('');
  const [sentAt, setSentAt] = useState(null);

  const [files, setFiles] = useState([]);
  const [sendError, setSendError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [traySize, setTraySize] = useState(readTraySize);
  const [viewer, setViewer] = useState({ open: false, mode: 'list', file: null, page: '' });

  const lastIdRef = useRef(0);
  const turnFromRef = useRef(0);
  const turnItemsRef = useRef([]);
  const seenIdsRef = useRef(new Set());
  const pendingRef = useRef([]);
  const workingRef = useRef(false);
  const turnStatusRef = useRef('idle');
  const turnElsewhereRef = useRef(false);
  const sentAtRef = useRef(null);
  const messagesRef = useRef([]);
  const sendingRef = useRef(false);
  const dragDepthRef = useRef(0);

  pendingRef.current = pending;
  workingRef.current = working;
  turnStatusRef.current = turnStatus;
  turnElsewhereRef.current = turnElsewhere;
  sentAtRef.current = sentAt;
  messagesRef.current = messages;

  const draftKey = app ? `emw.draft.${app}` : '';

  const handleTraySize = useCallback((next) => {
    const clean = next === 'line' ? 'line' : 'full';
    setTraySize(clean);
    try {
      localStorage.setItem(TRAY_SIZE_KEY, clean);
    } catch {}
  }, []);

  const fetchJson = useCallback(async (url, opts = {}) => {
    const r = await fetch(url, { credentials: 'same-origin', ...opts });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) {
      onAuthError?.();
      const err = new Error('Signed out');
      err.code = r.status;
      throw err;
    }
    if (r.status === 402) {
      const msg = d.error || 'Subscription required';
      onPlanError?.(msg);
      const err = new Error(msg);
      err.code = 402;
      throw err;
    }
    if (!r.ok) {
      const err = new Error(d.error || d.detail || `HTTP ${r.status}`);
      err.code = r.status;
      throw err;
    }
    return d;
  }, [onAuthError, onPlanError]);

  // Reset conversation state on app switch
  useEffect(() => {
    lastIdRef.current = 0;
    turnFromRef.current = 0;
    turnItemsRef.current = [];
    seenIdsRef.current = new Set();
    setMessages([]);
    setPending([]);
    setWorking(false);
    setStopping(false);
    setTurnItems([]);
    setTurnStatus('idle');
    setTurnLine(null);
    setTurnElsewhere(false);
    setTurnError('');
    setLiveAnswer('');
    setSendError('');
    setLoadErr('');
    setFiles((prev) => {
      prev.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
      return [];
    });
    setViewer({ open: false, mode: 'list', file: null, page: '' });
  }, [app]);

  // One turn-record fetch
  const readTurns = useCallback(async (targetApp, signal) => {
    const from = turnFromRef.current;
    const d = await fetchJson(`/api/turns?app=${encodeURIComponent(targetApp)}&since=${from}`, { signal });
    const incoming = d.items || [];
    const total = Number(d.total || 0);
    if (total < from) {
      turnFromRef.current = 0;
      turnItemsRef.current = [];
      return readTurns(targetApp, signal);
    }
    let nextItems = turnItemsRef.current;
    if (!from) {
      nextItems = incoming;
    } else if (incoming.length) {
      let overlap = -1;
      for (let i = nextItems.length - 1; i >= 0; i--) {
        if (sameTurnItem(nextItems[i], incoming[0])) {
          overlap = i;
          break;
        }
      }
      nextItems = (overlap >= 0 ? nextItems.slice(0, overlap) : nextItems).concat(incoming);
    }
    turnItemsRef.current = nextItems;
    const st = d.status || 'idle';
    if (st === 'running') {
      let lastUserIdx = -1;
      for (let i = incoming.length - 1; i >= 0; i--) {
        if (incoming[i].kind === 'user') {
          lastUserIdx = i;
          break;
        }
      }
      turnFromRef.current = lastUserIdx >= 0 ? from + lastUserIdx : from;
    } else {
      turnFromRef.current = total;
      setStopping(false);
    }
    setTurnItems(nextItems);
    setTurnStatus(st);
    setTurnLine(d.line && typeof d.line === 'object' && d.line.words ? d.line : null);
    setTurnElsewhere(st === 'idle' && Boolean(d.elsewhere || d.busy));
    setTurnError(d.error || '');
    if ('posting' in d) {
      setLiveAnswer(d.posting && d.posting.text ? String(d.posting.text) : '');
    }
  }, [fetchJson]);

  // Long-poll /api/messages for the active app
  useEffect(() => {
    if (!app || !signedIn) return undefined;
    let alive = true;
    const ctrl = new AbortController();
    setLoading(true);

    (async () => {
      readTurns(app, ctrl.signal).catch(() => {});
      while (alive) {
        try {
          const since = lastIdRef.current;
          const wait = since > 0 ? '&wait=1' : '';
          const d = await fetchJson(`/api/messages?app=${encodeURIComponent(app)}&since=${since}${wait}`, {
            signal: ctrl.signal,
          });
          if (!alive) break;
          setLoading(false);
          setLoadErr('');
          const incoming = d.messages || [];
          let gotAgent = false;
          if (incoming.length) {
            const added = [];
            for (const m of incoming) {
              if (!seenIdsRef.current.has(m.id)) {
                seenIdsRef.current.add(m.id);
                added.push(m);
                if (m.id > lastIdRef.current) lastIdRef.current = m.id;
                if (m.kind !== 'human') gotAgent = true;
              }
            }
            if (added.length) {
              setMessages((prev) => prev.concat(added));
              const humanAdded = added.filter((m) => m.kind === 'human');
              if (humanAdded.length) {
                setPending((prev) =>
                  prev.filter((p) => {
                    if (p.serverId && humanAdded.some((m) => m.id === p.serverId)) return false;
                    if (humanAdded.some((m) => String(m.text || '').trim() === String(p.text || '').trim())) return false;
                    return true;
                  })
                );
              }
              if (gotAgent) {
                setLiveAnswer('');
                setStopping(false);
                onAgentMessage?.(app);
              }
            }
          }
          const w = Boolean(d.working);
          setWorking(w);
          if (!w && gotAgent) {
            readTurns(app, ctrl.signal).catch(() => {});
          }
          if (!incoming.length) {
            await sleep(since === 0 ? 450 : 120);
          }
        } catch (err) {
          if (!alive || err?.name === 'AbortError') break;
          setLoading(false);
          if (err?.code === 401 || err?.code === 403) break;
          setLoadErr(err.message || 'Connection interrupted');
          await sleep(2500);
        }
      }
    })();

    return () => {
      alive = false;
      ctrl.abort();
    };
  }, [app, signedIn, fetchJson, readTurns, onAgentMessage]);

  // Turns polling loop while working / waiting / interrupted / busy elsewhere
  useEffect(() => {
    if (!app || !signedIn) return undefined;
    let alive = true;
    const ctrl = new AbortController();

    const shouldPoll = () => {
      if (workingRef.current || turnStatusRef.current === 'running' || turnStatusRef.current === 'interrupted') {
        return true;
      }
      const sa = sentAtRef.current;
      const answered = Boolean(
        sa && messagesRef.current.some((m) => m.kind !== 'human' && Number(m.id) > Number(sa.id || 0))
      );
      if (sa && sa.app === app && Date.now() - sa.at < 120000 && !answered) return true;
      if (turnElsewhereRef.current) return true;
      return false;
    };

    const tick = async () => {
      while (alive) {
        if (!document.hidden && shouldPoll()) {
          try {
            await readTurns(app, ctrl.signal);
          } catch {}
        }
        const delay = turnElsewhereRef.current && turnStatusRef.current !== 'running' ? 4000 : 1400;
        await sleep(delay);
      }
    };
    tick();

    const onVis = () => {
      if (!document.hidden && shouldPoll()) {
        readTurns(app, ctrl.signal).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      alive = false;
      ctrl.abort();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [app, signedIn, readTurns]);

  const handleAddFiles = useCallback((fileList) => {
    setSendError('');
    const incoming = Array.from(fileList || []);
    setFiles((prev) => {
      const next = [...prev];
      for (const raw of incoming) {
        const f = pastedName(raw);
        if (next.length >= MAX_FILES) {
          setSendError(`At most ${MAX_FILES} files per message.`);
          break;
        }
        if (f.size > MAX_FILE_BYTES) {
          setSendError(`${f.name} is over 25 MB.`);
          continue;
        }
        const isImg = /^image\//.test(f.type || '');
        next.push({
          key: `${f.name}-${f.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: f.name,
          size: f.size,
          type: f.type,
          file: f,
          previewUrl: isImg ? URL.createObjectURL(f) : '',
        });
      }
      return next;
    });
  }, []);

  const handleRemoveFile = useCallback((idxOrFile) => {
    setFiles((prev) => {
      const idx = typeof idxOrFile === 'number' ? idxOrFile : prev.indexOf(idxOrFile);
      if (idx < 0 || idx >= prev.length) return prev;
      const item = prev[idx];
      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  }, []);

  const handleSend = useCallback(async (overrideText) => {
    if (sendingRef.current || !app) return false;
    const fromComposer = typeof overrideText !== 'string';
    const rawText = fromComposer
      ? (draftKey ? defaultDraftStore.get(draftKey).text : '')
      : overrideText;
    const text = String(rawText || '').trim();
    const attached = fromComposer ? files : [];
    if (!text && !attached.length) return false;

    sendingRef.current = true;
    setSendError('');
    if (fromComposer && draftKey) {
      defaultDraftStore.clear(draftKey);
    }

    const optimisticId = `pend-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const optimistic = {
      id: optimisticId,
      serverId: 0,
      text,
      at: Date.now(),
      files: attached.map((f) => ({ name: f.name, type: f.type, size: f.size, previewUrl: f.previewUrl })),
    };
    setPending((prev) => prev.concat(optimistic));
    if (fromComposer && attached.length) {
      setFiles([]);
    }

    try {
      const encodedFiles = attached.length
        ? await Promise.all(
            attached.map(async (f) => ({
              name: f.name,
              b64: await fileToBase64(f.file),
            }))
          )
        : [];
      const r = await fetchJson(`/api/post?app=${encodeURIComponent(app)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, files: encodedFiles }),
      });
      attached.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
      const mid = Number(r?.id || 0);
      if (mid && seenIdsRef.current.has(mid)) {
        setPending((prev) => prev.filter((p) => p.id !== optimisticId));
      } else if (mid) {
        setPending((prev) => prev.map((p) => (p.id === optimisticId ? { ...p, serverId: mid } : p)));
      }
      setSentAt({ app, id: mid || lastIdRef.current, at: Date.now() });
      setTurnError('');
      return true;
    } catch (err) {
      setPending((prev) => prev.filter((p) => p.id !== optimisticId));
      if (fromComposer) {
        if (draftKey && text && !defaultDraftStore.get(draftKey).text.trim()) {
          defaultDraftStore.update(draftKey, (prev) => ({ ...prev, text }));
        }
        if (attached.length) setFiles(attached);
      }
      if (err?.code !== 401 && err?.code !== 402 && err?.code !== 403) {
        setSendError(err.message || 'Could not send message.');
      }
      return false;
    } finally {
      sendingRef.current = false;
    }
  }, [app, draftKey, files, fetchJson]);

  const handleStop = useCallback(async () => {
    if (!app) return;
    setStopping(true);
    try {
      const r = await fetchJson(`/api/stop?app=${encodeURIComponent(app)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!r?.stopped) setStopping(false);
    } catch {
      setStopping(false);
    }
  }, [app, fetchJson]);

  const handleRetry = useCallback(() => {
    const lastHuman = [...messagesRef.current].reverse().find((m) => m.kind === 'human' && (m.text || '').trim());
    if (lastHuman) {
      handleSend(lastHuman.text);
    }
  }, [handleSend]);

  const handleAskSend = useCallback(
    async (answers, askSpec) => {
      const text = typeof answers === 'string' ? answers : answerText(askSpec || [], answers);
      if (text) await handleSend(text);
    },
    [handleSend]
  );

  const chatFiles = useMemo(() => collectChatFiles(messages, app), [messages, app]);

  const handleOpenFile = useCallback(
    (target) => {
      if (!target) return;
      if (typeof target === 'string') {
        const [rawName, frag = ''] = target.split('#');
        const cleanName = rawName.split('/').pop();
        const found = chatFiles.find((f) => f.name.toLowerCase() === (cleanName || '').toLowerCase());
        if (found) {
          const m = /page=(\d+)/i.exec(frag);
          setViewer({ open: true, mode: 'file', file: found, page: m ? m[1] : '' });
        }
        return;
      }
      const match = chatFiles.find((f) => (target.id && f.id === target.id) || f.url === target.url) || target;
      setViewer({ open: true, mode: 'file', file: match, page: '' });
    },
    [chatFiles]
  );

  const currentUser = useMemo(
    () => (me ? { id: me.email, name: me.name || me.email || 'You' } : { id: 'me', name: 'You' }),
    [me]
  );

  const view = useMemo(
    () =>
      buildView({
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
        onTraySizeChange: handleTraySize,
        onStop: handleStop,
        onRetry: handleRetry,
      }),
    [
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
      handleTraySize,
      handleStop,
      handleRetry,
    ]
  );

  const onDragEnter = (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };
  const onDragOver = (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  };
  const onDragLeave = (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };
  const onDrop = (e) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    if (e.dataTransfer?.files?.length) handleAddFiles(e.dataTransfer.files);
  };

  const header = (
    <div className="emw-chat-head">
      <span className="micro emw-chat-label">{`Chat · ${agentName}`}</span>
      {chatFiles.length > 0 ? (
        <button
          type="button"
          className="btn sm ico emw-files-btn"
          title="Files in this chat"
          aria-label="Files in this chat"
          onClick={() => setViewer({ open: true, mode: 'list', file: null, page: '' })}
        >
          {FOLDER_ICON}
          <span>{chatFiles.length}</span>
        </button>
      ) : null}
    </div>
  );

  const isPersonal = app === '_me';
  const showPersonalChips = isPersonal && messages.length === 0 && pending.length === 0 && !loading;

  return (
    <div
      className={`emw-chat-root k-root${dragOver ? ' drag' : ''}`}
      data-theme="dark"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <AgentUI
        boardKey={app || ''}
        header={header}
        messages={view.messages}
        liveAnswer={liveAnswer}
        currentUser={currentUser}
        loading={loading}
        error={loadErr}
        working={view.isWorking}
        turnNote={view.turnNote}
        hero={{
          agentName,
          avatar: '/ui/logo.png',
          title: isPersonal ? 'Ask anything about EMWaver' : 'What should this app do?',
          subtitle: isPersonal
            ? 'Download Gerbers, order on JLCPCB, learn how EMWaver works, or describe an app to build.'
            : 'Describe what you want, ask how the signal works, or drop a datasheet.',
        }}
        onOpenFile={handleOpenFile}
        onAskSend={handleAskSend}
        workTrayProps={view.workTrayProps}
        composerProps={{
          draftKey: draftKey || undefined,
          placeholder: isPersonal ? 'Ask about EMWaver, Gerbers, JLCPCB, or a board…' : `Message ${agentName}…`,
          ariaLabel: `Message ${agentName}`,
          working: view.isWorking,
          queues: true,
          stopping,
          files,
          onAddFiles: handleAddFiles,
          onRemoveFile: handleRemoveFile,
          onSend: () => handleSend(),
          onStop: handleStop,
          error: sendError,
        }}
      />
      {showPersonalChips ? (
        <div className="emw-quick-chips" role="group" aria-label="Quick actions">
          {PERSONAL_QUICK_ACTIONS.map((qa) => (
            <button
              key={qa.label}
              type="button"
              className="emw-quick-chip"
              onClick={() => handleSend(qa.prompt)}
            >
              {qa.label}
            </button>
          ))}
        </div>
      ) : null}

      {dragOver ? (
        <div className="emw-drop" aria-hidden="true">
          <div className="emw-drop-card">
            <span className="emw-drop-plus">+</span>
            <b>Drop files to attach</b>
            <span>Datasheets, schematics, or screenshots go with your next message.</span>
          </div>
        </div>
      ) : null}

      <FileViewerModal
        open={viewer.open}
        mode={viewer.mode}
        file={viewer.file}
        page={viewer.page}
        files={chatFiles}
        appTitle={appTitle || app || ''}
        onSelectFile={(f) => setViewer({ open: true, mode: 'file', file: f, page: '' })}
        onBackToList={() => setViewer({ open: true, mode: 'list', file: null, page: '' })}
        onClose={() => setViewer((v) => ({ ...v, open: false }))}
      />
    </div>
  );
}
