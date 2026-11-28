import { useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import type { DocumentType, SampleSummary } from "../types";

export type SourceTab = "samples" | "upload" | "url";

interface SourcePaneProps {
  samples: SampleSummary[];
  samplesLoading: boolean;
  samplesError: string | null;
  activeTab: SourceTab;
  onTabChange: (tab: SourceTab) => void;
  documentType: DocumentType;
  onDocumentTypeChange: (documentType: DocumentType) => void;
  selectedSampleId: string | null;
  onSelectSample: (sampleId: string) => void;
  onRunDemo: () => void;
  demoBusy: boolean;
  uploadFile: File | null;
  onUploadFileChange: (file: File | null) => void;
  onRunUpload: () => void;
  uploadBusy: boolean;
  urlValue: string;
  onUrlChange: (value: string) => void;
  onRunUrl: () => void;
  urlBusy: boolean;
  byokActive: boolean;
  previewText: string;
  previewImageDataUri: string | null;
  previewLabel: string;
  error: string | null;
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function SourcePane(props: SourcePaneProps) {
  const {
    samples,
    samplesLoading,
    samplesError,
    activeTab,
    onTabChange,
    documentType,
    onDocumentTypeChange,
    selectedSampleId,
    onSelectSample,
    onRunDemo,
    demoBusy,
    uploadFile,
    onUploadFileChange,
    onRunUpload,
    uploadBusy,
    urlValue,
    onUrlChange,
    onRunUrl,
    urlBusy,
    byokActive,
    previewText,
    previewImageDataUri,
    previewLabel,
    error,
  } = props;

  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const acceptFile = (file: File | null) => {
    if (!file) {
      onUploadFileChange(null);
      setLocalError(null);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setLocalError("The selected file exceeds the 10 MB upload limit.");
      onUploadFileChange(null);
      return;
    }
    setLocalError(null);
    onUploadFileChange(file);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0] ?? null;
    acceptFile(file);
  };

  const handleInput = (event: ChangeEvent<HTMLInputElement>) => {
    acceptFile(event.target.files?.[0] ?? null);
  };

  const busy = demoBusy || uploadBusy || urlBusy;

  return (
    <section className="pane" aria-label="Document source">
      <header className="pane-header">
        <span className="pane-title">1. Source Document</span>
        <div className="segmented" role="group" aria-label="Document schema">
          <button
            type="button"
            className={documentType === "invoice" ? "active" : ""}
            onClick={() => onDocumentTypeChange("invoice")}
          >
            Invoice
          </button>
          <button
            type="button"
            className={documentType === "contract" ? "active" : ""}
            onClick={() => onDocumentTypeChange("contract")}
          >
            Service Contract
          </button>
        </div>
      </header>

      <div className="pane-body">
        <div className="tabs" role="tablist" aria-label="Input source">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "samples"}
            className={`tab ${activeTab === "samples" ? "tab-active" : ""}`}
            onClick={() => onTabChange("samples")}
          >
            Demo Samples (No Key)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "upload"}
            className={`tab ${activeTab === "upload" ? "tab-active" : ""}`}
            onClick={() => onTabChange("upload")}
          >
            Upload PDF / Image
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "url"}
            className={`tab ${activeTab === "url" ? "tab-active" : ""}`}
            onClick={() => onTabChange("url")}
          >
            Fetch URL
          </button>
        </div>

        {activeTab === "samples" && (
          <div className="stack">
            {samplesLoading && <div className="alert alert-info">Loading demo samples...</div>}
            {samplesError && <div className="alert alert-error">{samplesError}</div>}
            {!samplesLoading && !samplesError && samples.length === 0 && (
              <div className="alert alert-info">No demo samples are available.</div>
            )}
            <div className="sample-list">
              {samples.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  className={`sample-card ${selectedSampleId === sample.id ? "selected" : ""}`}
                  onClick={() => onSelectSample(sample.id)}
                >
                  <span>
                    <span className="sample-title">{sample.title}</span>
                    <span className="sample-summary">{sample.summary}</span>
                  </span>
                  <span className="sample-meta">
                    {sample.document_type}
                    <br />
                    {sample.char_count} chars
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-accent btn-block"
              onClick={onRunDemo}
              disabled={busy || !selectedSampleId}
            >
              {demoBusy ? <span className="spinner" /> : null}
              {demoBusy ? "Running extraction..." : "Run Demo Extraction"}
            </button>
            <p className="field-hint">
              Demo replays are deterministic and need no API key. Click any sample to run it
              immediately.
            </p>
          </div>
        )}

        {activeTab === "upload" && (
          <div className="stack">
            <div
              className={`dropzone ${dragging ? "dragging" : ""}`}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => inputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  inputRef.current?.click();
                }
              }}
            >
              <div className="dropzone-title">Drop a PDF, PNG, JPG, or WebP file here</div>
              <div className="dropzone-hint">or click to browse. Maximum size 10 MB.</div>
              <input
                ref={inputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                onChange={handleInput}
                hidden
              />
            </div>

            {uploadFile && (
              <div className="file-chip">
                <span>
                  {uploadFile.name} · {formatBytes(uploadFile.size)}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => acceptFile(null)}
                >
                  Remove
                </button>
              </div>
            )}

            {localError && <div className="alert alert-error">{localError}</div>}

            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={onRunUpload}
              disabled={busy || !uploadFile}
            >
              {uploadBusy ? <span className="spinner" /> : null}
              {uploadBusy ? "Extracting..." : "Extract Uploaded Document"}
            </button>

            {!byokActive && (
              <div className="alert alert-warn">
                Live file extraction requires a BYOK API key. Open BYOK API Settings to add one,
                or use the demo samples which need no key.
              </div>
            )}
          </div>
        )}

        {activeTab === "url" && (
          <div className="stack">
            <div className="field">
              <label className="field-label" htmlFor="source-url">
                Public document URL
              </label>
              <input
                id="source-url"
                className="input input-mono"
                type="url"
                placeholder="https://example.com/invoice.html"
                value={urlValue}
                onChange={(event) => onUrlChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && urlValue.trim() && !busy) {
                    onRunUrl();
                  }
                }}
              />
              <span className="field-hint">
                Only public HTTPS pages are fetched. Loopback, private, and link-local addresses
                are rejected by the server.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={onRunUrl}
              disabled={busy || !urlValue.trim()}
            >
              {urlBusy ? <span className="spinner" /> : null}
              {urlBusy ? "Fetching and extracting..." : "Fetch URL and Extract"}
            </button>
            {!byokActive && (
              <div className="alert alert-warn">
                URL extraction runs a live model call and requires a BYOK API key.
              </div>
            )}
          </div>
        )}

        {error && <div className="alert alert-error">{error}</div>}

        <div className="preview">
          <div className="preview-head">
            <span>Original document preview</span>
            <span>{previewLabel}</span>
          </div>
          {previewImageDataUri ? (
            <img className="preview-image" src={previewImageDataUri} alt="Uploaded document preview" />
          ) : previewText ? (
            <pre className="preview-text">{previewText}</pre>
          ) : (
            <div className="preview-empty">
              Select a demo sample, upload a document, or fetch a URL to preview the source text.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
