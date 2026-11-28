import { useEffect, useState } from "react";
import { PROVIDER_PRESETS } from "../types";
import type { ByokSettings } from "../types";

interface ByokDrawerProps {
  open: boolean;
  settings: ByokSettings;
  onClose: () => void;
  onSave: (settings: ByokSettings) => void;
  onClear: () => void;
}

function presetIdFor(endpoint: string): string {
  const match = PROVIDER_PRESETS.find((preset) => preset.endpoint === endpoint);
  return match ? match.id : "custom";
}

export default function ByokDrawer({ open, settings, onClose, onSave, onClear }: ByokDrawerProps) {
  const [endpoint, setEndpoint] = useState(settings.endpoint);
  const [model, setModel] = useState(settings.model);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [presetId, setPresetId] = useState(presetIdFor(settings.endpoint));
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    if (open) {
      setEndpoint(settings.endpoint);
      setModel(settings.model);
      setApiKey(settings.apiKey);
      setPresetId(presetIdFor(settings.endpoint));
      setShowKey(false);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const handlePreset = (id: string) => {
    setPresetId(id);
    const preset = PROVIDER_PRESETS.find((item) => item.id === id);
    if (preset) {
      setEndpoint(preset.endpoint);
      setModel(preset.model);
    }
  };

  const activePreset = PROVIDER_PRESETS.find((preset) => preset.id === presetId);

  return (
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="BYOK API settings">
        <header className="drawer-head">
          <div>
            <h2 style={{ fontSize: 15 }}>BYOK API Settings</h2>
            <p className="small muted">
              Bring your own OpenAI-compatible key for live extraction of uploads and URLs.
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Close
          </button>
        </header>

        <div className="drawer-body">
          <div className="notice">
            Zero server retention: your API key is stored only in this browser (localStorage) and
            is sent per request in memory. The server never logs, echoes, or persists it.
          </div>

          <div className="field">
            <label className="field-label" htmlFor="byok-preset">
              Endpoint preset
            </label>
            <select
              id="byok-preset"
              className="select"
              value={presetId}
              onChange={(event) => handlePreset(event.target.value)}
            >
              {PROVIDER_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
              <option value="custom">Custom endpoint</option>
            </select>
            <span className="field-hint">
              {activePreset
                ? activePreset.note
                : "Custom endpoints must be HTTPS and on the server allowlist."}
            </span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="byok-endpoint">
              Chat completions endpoint
            </label>
            <input
              id="byok-endpoint"
              className="input input-mono"
              type="url"
              value={endpoint}
              onChange={(event) => {
                setEndpoint(event.target.value);
                setPresetId(presetIdFor(event.target.value));
              }}
              placeholder="https://api.openai.com/v1/chat/completions"
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="byok-model">
              Model
            </label>
            <input
              id="byok-model"
              className="input input-mono"
              type="text"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="gpt-4o-mini"
            />
            <span className="field-hint">
              Vision-capable models are required for image and scanned PDF uploads.
            </span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="byok-key">
              API key
            </label>
            <div className="inline" style={{ flexWrap: "nowrap" }}>
              <input
                id="byok-key"
                className="input input-mono"
                type={showKey ? "text" : "password"}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-..."
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowKey((value) => !value)}
              >
                {showKey ? "Hide" : "Show"}
              </button>
            </div>
            <span className="field-hint">
              Keys are never written to server logs. Demo samples work without any key.
            </span>
          </div>
        </div>

        <footer className="drawer-foot">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setApiKey("");
              setEndpoint(PROVIDER_PRESETS[0].endpoint);
              setModel(PROVIDER_PRESETS[0].model);
              setPresetId(PROVIDER_PRESETS[0].id);
              onClear();
            }}
          >
            Clear stored key
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              onSave({
                endpoint: endpoint.trim(),
                model: model.trim(),
                apiKey: apiKey.trim(),
              })
            }
          >
            Save settings
          </button>
        </footer>
      </aside>
    </div>
  );
}
