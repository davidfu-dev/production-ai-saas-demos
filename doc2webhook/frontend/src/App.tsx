import { useCallback, useEffect, useMemo, useState } from "react";
import ByokDrawer from "./components/ByokDrawer";
import ResultPane from "./components/ResultPane";
import SourcePane from "./components/SourcePane";
import type { SourceTab } from "./components/SourcePane";
import { extractFile, extractSample, extractUrl, fetchSamples, toProviderConfig } from "./api";
import { BYOK_STORAGE_KEY, DEFAULT_BYOK_SETTINGS } from "./types";
import type { ByokSettings, DocumentType, ExtractionResponse, SampleSummary } from "./types";

function loadByokSettings(): ByokSettings {
  try {
    const raw = window.localStorage.getItem(BYOK_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_BYOK_SETTINGS;
    }
    const parsed = JSON.parse(raw) as Partial<ByokSettings>;
    return {
      endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint : DEFAULT_BYOK_SETTINGS.endpoint,
      model: typeof parsed.model === "string" ? parsed.model : DEFAULT_BYOK_SETTINGS.model,
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
    };
  } catch {
    return DEFAULT_BYOK_SETTINGS;
  }
}

export default function App() {
  const [samples, setSamples] = useState<SampleSummary[]>([]);
  const [samplesLoading, setSamplesLoading] = useState(true);
  const [samplesError, setSamplesError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<SourceTab>("samples");
  const [documentType, setDocumentType] = useState<DocumentType>("invoice");
  const [selectedSampleId, setSelectedSampleId] = useState<string | null>(null);

  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [urlValue, setUrlValue] = useState("");

  const [result, setResult] = useState<ExtractionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [urlBusy, setUrlBusy] = useState(false);

  const [byok, setByok] = useState<ByokSettings>(() => loadByokSettings());
  const [drawerOpen, setDrawerOpen] = useState(false);

  const provider = useMemo(() => toProviderConfig(byok), [byok]);
  const byokActive = provider !== null;

  useEffect(() => {
    let cancelled = false;
    setSamplesLoading(true);
    fetchSamples()
      .then((response) => {
        if (cancelled) {
          return;
        }
        setSamples(response.samples);
        setSamplesError(null);
        if (response.samples.length > 0) {
          const initialId = response.samples[0].id;
          setSelectedSampleId((current) => current ?? initialId);
          void extractSample(initialId)
            .then((replayed) => {
              if (!cancelled) {
                setResult(replayed);
                setDocumentType(replayed.document_type);
              }
            })
            .catch(() => {
              // Ignore initial auto-replay error; user can still click manually.
            });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        setSamplesError(err instanceof Error ? err.message : "Failed to load demo samples");
      })
      .finally(() => {
        if (!cancelled) {
          setSamplesLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runSample = useCallback(async (sampleId: string) => {
    setDemoBusy(true);
    setError(null);
    try {
      const response = await extractSample(sampleId);
      setResult(response);
      setDocumentType(response.document_type);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sample extraction failed");
    } finally {
      setDemoBusy(false);
    }
  }, []);

  const handleSelectSample = (sampleId: string) => {
    setSelectedSampleId(sampleId);
    const sample = samples.find((item) => item.id === sampleId);
    if (sample) {
      setDocumentType(sample.document_type);
    }
    void runSample(sampleId);
  };

  const handleRunDemo = () => {
    if (selectedSampleId) {
      void runSample(selectedSampleId);
    }
  };

  const handleRunUpload = async () => {
    if (!uploadFile) {
      return;
    }
    setUploadBusy(true);
    setError(null);
    try {
      const response = await extractFile(uploadFile, documentType, provider);
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "File extraction failed");
    } finally {
      setUploadBusy(false);
    }
  };

  const handleRunUrl = async () => {
    const trimmed = urlValue.trim();
    if (!trimmed) {
      return;
    }
    setUrlBusy(true);
    setError(null);
    try {
      const response = await extractUrl(trimmed, documentType, provider);
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "URL extraction failed");
    } finally {
      setUrlBusy(false);
    }
  };

  const handleSaveByok = (settings: ByokSettings) => {
    setByok(settings);
    try {
      window.localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Storage can be unavailable in private browsing; settings stay in memory.
    }
    setDrawerOpen(false);
  };

  const handleClearByok = () => {
    setByok(DEFAULT_BYOK_SETTINGS);
    try {
      window.localStorage.removeItem(BYOK_STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
  };

  const previewText = result?.source_preview_text ?? "";
  const previewImageDataUri = result?.source_image_data_uri ?? null;
  const previewLabel = result ? result.source_label : "no source loaded";

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">D2W</div>
          <div className="brand-text">
            <div className="brand-title">Doc2Webhook</div>
            <div className="brand-subtitle">AI Invoice &amp; Contract Extraction Pipeline</div>
          </div>
        </div>
        <div className="topbar-actions">
          <span className={byokActive ? "pill pill-byok" : "pill pill-guest"}>
            <span className="pill-dot" />
            {byokActive ? `BYOK Active (${byok.model})` : "Guest Demo Mode (No Key)"}
          </span>
          <button type="button" className="btn" onClick={() => setDrawerOpen(true)}>
            BYOK API Settings
          </button>
        </div>
      </header>

      <main className="workspace">
        <SourcePane
          samples={samples}
          samplesLoading={samplesLoading}
          samplesError={samplesError}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          documentType={documentType}
          onDocumentTypeChange={setDocumentType}
          selectedSampleId={selectedSampleId}
          onSelectSample={handleSelectSample}
          onRunDemo={handleRunDemo}
          demoBusy={demoBusy}
          uploadFile={uploadFile}
          onUploadFileChange={setUploadFile}
          onRunUpload={handleRunUpload}
          uploadBusy={uploadBusy}
          urlValue={urlValue}
          onUrlChange={setUrlValue}
          onRunUrl={handleRunUrl}
          urlBusy={urlBusy}
          byokActive={byokActive}
          previewText={previewText}
          previewImageDataUri={previewImageDataUri}
          previewLabel={previewLabel}
          error={error}
        />
        <ResultPane result={result} busy={demoBusy || uploadBusy || urlBusy} />
      </main>

      <ByokDrawer
        open={drawerOpen}
        settings={byok}
        onClose={() => setDrawerOpen(false)}
        onSave={handleSaveByok}
        onClear={handleClearByok}
      />
    </div>
  );
}
