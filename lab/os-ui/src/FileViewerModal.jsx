/* Chat files list & viewer modal built on @kernel/ui-react's <Modal>. */
import { useEffect, useState } from 'react';
import { Modal } from '@kernel/ui-react';
import { isImageFile } from './turns.js';

const TEXT_EXT = /\.(txt|md|json|csv|c|h|cpp|hpp|ino|py|js|mjs|ts|html|css|xml|yaml|yml|toml|ini|log|sh|mk|Makefile|cfg|svg)$/i;
const PDF_EXT = /\.pdf$/i;

function fmtSize(n) {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

export function FileViewerModal({ open, mode, file, page, files, appTitle, onSelectFile, onBackToList, onClose }) {
  const [textContent, setTextContent] = useState(null);
  const [textErr, setTextErr] = useState('');
  const [loading, setLoading] = useState(false);

  const isPdf = Boolean(file && (file.mime === 'application/pdf' || PDF_EXT.test(file.name || '')));
  const isImg = Boolean(file && isImageFile(file));
  const isText = Boolean(file && !isPdf && !isImg && (/^text\//.test(file.mime || '') || TEXT_EXT.test(file.name || '')));

  useEffect(() => {
    if (!open || mode !== 'file' || !file || !isText) {
      setTextContent(null);
      setTextErr('');
      setLoading(false);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setTextErr('');
    fetch(file.url, { credentials: 'same-origin' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((t) => {
        if (alive) setTextContent(t.slice(0, 200000));
      })
      .catch((err) => {
        if (alive) setTextErr(err.message || 'Could not load file');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, mode, file?.url, isText]);

  if (!open) return null;

  const title =
    mode === 'list'
      ? `Files in this chat (${files.length})`
      : file?.name || 'File';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      wide={mode === 'file' && (isPdf || isImg || isText)}
      className="emw-file-modal"
    >
      {mode === 'list' ? (
        <div className="emw-flist">
          {!files.length ? (
            <div className="emw-flist-empty">No files shared in this chat yet.</div>
          ) : (
            files.map((f) => (
              <div key={f.id || f.name} className="emw-frow">
                <button type="button" className="emw-frow-main" onClick={() => onSelectFile(f)}>
                  <span className="emw-frow-name">{f.name}</span>
                  <span className="emw-frow-meta">
                    {[fmtSize(f.size), f.from].filter(Boolean).join(' · ')}
                  </span>
                </button>
                <a className="k-btn sm" href={f.downloadUrl} download={f.name}>
                  Download
                </a>
              </div>
            ))
          )}
        </div>
      ) : file ? (
        <div className="emw-fview">
          <div className="emw-fview-bar">
            {files.length > 1 ? (
              <button type="button" className="k-btn sm ghost" onClick={onBackToList}>
                ← All files ({files.length})
              </button>
            ) : (
              <span className="emw-frow-meta">{appTitle}</span>
            )}
            <div className="emw-fview-acts">
              <a className="k-btn sm" href={file.url} target="_blank" rel="noopener noreferrer">
                Open in tab
              </a>
              <a className="k-btn sm primary" href={file.downloadUrl} download={file.name}>
                Download
              </a>
            </div>
          </div>

          {isImg ? (
            <div className="emw-fview-img">
              <img src={file.url} alt={file.name} />
            </div>
          ) : isPdf ? (
            <iframe
              className="emw-fview-pdf"
              title={file.name}
              src={page ? `${file.url}#page=${encodeURIComponent(page)}` : file.url}
            />
          ) : isText ? (
            <div className="emw-fview-code">
              {loading ? (
                <div className="emw-flist-empty">Loading…</div>
              ) : textErr ? (
                <div className="emw-flist-empty err">{textErr}</div>
              ) : (
                <pre><code>{textContent}</code></pre>
              )}
            </div>
          ) : (
            <div className="emw-flist-empty">
              Preview is not available for this file type. Use Download to open it.
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
