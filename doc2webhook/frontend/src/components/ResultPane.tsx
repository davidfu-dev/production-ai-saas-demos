import { useMemo, useState } from "react";
import { dispatchWebhook, downloadBlob, exportCsv } from "../api";
import type {
  ContractExtraction,
  ExtractionResponse,
  InvoiceExtraction,
  WebhookDispatchResult,
} from "../types";

interface ResultPaneProps {
  result: ExtractionResponse | null;
  busy: boolean;
}

type OutputTab = "table" | "json";

function isInvoice(data: ExtractionResponse["data"]): data is InvoiceExtraction {
  return data.document_type === "invoice";
}

function formatMoney(value: number | null | undefined, currency: string | null | undefined): string {
  if (value === null || value === undefined) {
    return "—";
  }
  const code = currency && /^[A-Z]{3}$/.test(currency) ? currency : "";
  const formatted = value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
  return code ? `${code} ${formatted}` : formatted;
}

function formatCost(value: number): string {
  return `$${value.toFixed(6)}`;
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return String(value);
}

function retryBadgeClass(attempts: number): string {
  return attempts > 1 ? "badge badge-warn" : "badge badge-ok";
}

function statusBadgeClass(status: string): string {
  if (status === "passed") {
    return "badge badge-ok";
  }
  if (status === "upstream_error") {
    return "badge badge-bad";
  }
  return "badge badge-warn";
}

function InvoiceTable({ data }: { data: InvoiceExtraction }) {
  const rows: Array<[string, string]> = [
    ["invoice_number", data.invoice_number],
    ["vendor_name", data.vendor_name],
    ["vendor_address", formatValue(data.vendor_address)],
    ["client_name", data.client_name],
    ["issue_date", data.issue_date],
    ["due_date", formatValue(data.due_date)],
    ["currency", data.currency],
    ["payment_terms", formatValue(data.payment_terms)],
  ];

  return (
    <div className="stack">
      <div className="section">
        <span className="section-title">Invoice metadata</span>
        <table className="kv-table">
          <tbody>
            {rows.map(([key, value]) => (
              <tr key={key}>
                <th scope="row">{key}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="section">
        <span className="section-title">Line items</span>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Description</th>
              <th scope="col" className="num">
                Qty
              </th>
              <th scope="col" className="num">
                Unit price
              </th>
              <th scope="col" className="num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {data.line_items.map((item, index) => (
              <tr key={`${item.description}-${index}`}>
                <td className="num">{index + 1}</td>
                <td>{item.description}</td>
                <td className="num">{item.quantity.toLocaleString("en-US")}</td>
                <td className="num">{formatMoney(item.unit_price, data.currency)}</td>
                <td className="num">{formatMoney(item.amount, data.currency)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>Subtotal</td>
              <td className="num">{formatMoney(data.subtotal, data.currency)}</td>
            </tr>
            <tr>
              <td colSpan={4}>Tax</td>
              <td className="num">{formatMoney(data.tax_amount, data.currency)}</td>
            </tr>
            <tr>
              <td colSpan={4}>Discount</td>
              <td className="num">{formatMoney(data.discount_amount, data.currency)}</td>
            </tr>
            <tr>
              <td colSpan={4}>Total</td>
              <td className="num">{formatMoney(data.total_amount, data.currency)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {!data.math_check_passed && data.math_discrepancy_note && (
        <div className="alert alert-warn">{data.math_discrepancy_note}</div>
      )}
    </div>
  );
}

function ContractTable({ data }: { data: ContractExtraction }) {
  const rows: Array<[string, string]> = [
    ["contract_title", data.contract_title],
    ["contract_type", data.contract_type],
    ["effective_date", formatValue(data.effective_date)],
    ["expiration_or_term", formatValue(data.expiration_or_term)],
    ["governing_law", formatValue(data.governing_law)],
    ["payment_schedule", formatValue(data.payment_schedule)],
    ["total_contract_value", formatMoney(data.total_contract_value, data.currency)],
    ["currency", formatValue(data.currency)],
    ["auto_renewal", formatValue(data.auto_renewal)],
    ["termination_notice_days", formatValue(data.termination_notice_days)],
    ["liability_cap", formatValue(data.liability_cap)],
  ];

  return (
    <div className="stack">
      <div className="section">
        <span className="section-title">Contract metadata</span>
        <table className="kv-table">
          <tbody>
            {rows.map(([key, value]) => (
              <tr key={key}>
                <th scope="row">{key}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="section">
        <span className="section-title">Parties</span>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Role</th>
              <th scope="col">Jurisdiction</th>
            </tr>
          </thead>
          <tbody>
            {data.parties.map((party, index) => (
              <tr key={`${party.name}-${index}`}>
                <td>{party.name}</td>
                <td>{party.role}</td>
                <td>{formatValue(party.jurisdiction)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="section">
        <span className="section-title">Key obligations</span>
        <ul className="list-plain">
          {data.key_obligations.map((item, index) => (
            <li key={`obligation-${index}`}>{item}</li>
          ))}
        </ul>
      </div>

      <div className="section">
        <span className="section-title">Risk flags</span>
        {data.risk_flags.length === 0 ? (
          <p className="small muted">No risk flags were reported.</p>
        ) : (
          <ul className="list-plain">
            {data.risk_flags.map((item, index) => (
              <li key={`risk-${index}`}>{item}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function ResultPane({ result, busy }: ResultPaneProps) {
  const [outputTab, setOutputTab] = useState<OutputTab>("table");
  const [showRetryLog, setShowRetryLog] = useState(false);
  const [copied, setCopied] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);

  const [webhookUrl, setWebhookUrl] = useState("");
  const [headerName, setHeaderName] = useState("");
  const [headerValue, setHeaderValue] = useState("");
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<WebhookDispatchResult | null>(null);

  const jsonText = useMemo(
    () => (result ? JSON.stringify(result.data, null, 2) : ""),
    [result],
  );

  const handleCopy = async () => {
    if (!jsonText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const handleExportCsv = async () => {
    if (!result) {
      return;
    }
    setCsvBusy(true);
    setCsvError(null);
    try {
      const blob = await exportCsv(result.document_type, result.data);
      downloadBlob(blob, `extracted-${result.document_type}.csv`);
    } catch (error) {
      setCsvError(error instanceof Error ? error.message : "CSV export failed");
    } finally {
      setCsvBusy(false);
    }
  };

  const handleSendWebhook = async () => {
    if (!result || !webhookUrl.trim()) {
      return;
    }
    setWebhookBusy(true);
    setWebhookError(null);
    setDelivery(null);
    try {
      const payload = {
        event: "doc2webhook.extraction.completed",
        mode: result.mode,
        document_type: result.document_type,
        source_label: result.source_label,
        data: result.data,
        validation: result.validation,
        telemetry: result.telemetry,
      } as unknown as Record<string, unknown>;
      const response = await dispatchWebhook({
        webhook_url: webhookUrl.trim(),
        payload,
        custom_header_name: headerName.trim() || null,
        custom_header_value: headerName.trim() ? headerValue : null,
      });
      setDelivery(response);
    } catch (error) {
      setWebhookError(error instanceof Error ? error.message : "Webhook dispatch failed");
    } finally {
      setWebhookBusy(false);
    }
  };

  if (!result) {
    return (
      <section className="pane" aria-label="Extraction result">
        <header className="pane-header">
          <span className="pane-title">2. Validated Output</span>
        </header>
        <div className="empty">
          <span className="empty-title">No extraction yet</span>
          <span className="empty-text">
            {busy
              ? "Running the extraction pipeline..."
              : "Run a demo sample, upload a document, or fetch a URL to see validated JSON, telemetry, CSV export, and webhook delivery."}
          </span>
        </div>
      </section>
    );
  }

  const { validation, telemetry } = result;
  const autoRepaired = validation.attempts > 1;
  const invoiceData = isInvoice(result.data) ? result.data : null;

  return (
    <section className="pane" aria-label="Extraction result">
      <header className="pane-header">
        <span className="pane-title">2. Validated Output</span>
        <div className="inline">
          <span className={result.mode === "demo_replay" ? "badge badge-neutral" : "badge badge-ok"}>
            {result.mode === "demo_replay" ? "demo_replay" : "live_byok"}
          </span>
          <span className="badge badge-neutral">{result.document_type}</span>
        </div>
      </header>

      <div className="pane-body">
        <div className="inline small muted">
          <span className="mono">{result.source_label}</span>
        </div>

        <div className="metrics">
          <div className="metric">
            <div className="metric-label">Schema</div>
            <div className="metric-value">
              <span className={validation.valid ? "badge badge-ok" : "badge badge-bad"}>
                {validation.valid ? "Schema Valid" : "Schema Invalid"}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="metric metric-button"
            onClick={() => setShowRetryLog((value) => !value)}
            aria-expanded={showRetryLog}
          >
            <div className="metric-label">Retry attempts</div>
            <div className="metric-value">
              <span className={retryBadgeClass(validation.attempts)}>
                {validation.attempts}/{1 + validation.max_retries}
                {autoRepaired ? " · Auto-Repaired" : ""}
              </span>
            </div>
          </button>

          <div className="metric">
            <div className="metric-label">Latency</div>
            <div className="metric-value">{telemetry.latency_ms} ms</div>
          </div>

          <div className="metric">
            <div className="metric-label">Total tokens</div>
            <div className="metric-value">{telemetry.total_tokens.toLocaleString("en-US")}</div>
          </div>

          <div className="metric">
            <div className="metric-label">Estimated cost</div>
            <div className="metric-value">{formatCost(telemetry.estimated_cost_usd)}</div>
          </div>

          {invoiceData && (
            <div className="metric">
              <div className="metric-label">Math check</div>
              <div className="metric-value">
                <span
                  className={invoiceData.math_check_passed ? "badge badge-ok" : "badge badge-bad"}
                >
                  {invoiceData.math_check_passed ? "Reconciled" : "Mismatch"}
                </span>
              </div>
            </div>
          )}
        </div>

        {showRetryLog && (
          <div className="retry-log">
            <div className="inline small muted">
              <span className="mono">
                retry_log · model {telemetry.model} · prompt {telemetry.prompt_tokens} / completion{" "}
                {telemetry.completion_tokens}
              </span>
            </div>
            {validation.retry_log.map((entry) => (
              <div className="retry-row" key={`attempt-${entry.attempt}`}>
                <span className="retry-attempt">#{entry.attempt}</span>
                <span style={{ minWidth: 0 }}>
                  <span className={statusBadgeClass(entry.status)}>{entry.status}</span>{" "}
                  <span className="mono small muted">{entry.latency_ms} ms</span>
                  {entry.error_summary && <div className="retry-error">{entry.error_summary}</div>}
                </span>
              </div>
            ))}
            {validation.warnings.length > 0 && (
              <div className="alert alert-warn">{validation.warnings.join("\n")}</div>
            )}
          </div>
        )}

        <div className="inline">
          <div className="segmented" role="group" aria-label="Output view">
            <button
              type="button"
              className={outputTab === "table" ? "active" : ""}
              onClick={() => setOutputTab("table")}
            >
              Structured Table View
            </button>
            <button
              type="button"
              className={outputTab === "json" ? "active" : ""}
              onClick={() => setOutputTab("json")}
            >
              Raw JSON View
            </button>
          </div>
          <span className="spacer" />
          {outputTab === "json" && (
            <button type="button" className="btn btn-sm" onClick={handleCopy}>
              {copied ? "Copied" : "Copy JSON"}
            </button>
          )}
        </div>

        {outputTab === "table" ? (
          invoiceData ? (
            <InvoiceTable data={invoiceData} />
          ) : (
            <ContractTable data={result.data as ContractExtraction} />
          )
        ) : (
          <pre className="json-view">{jsonText}</pre>
        )}
      </div>

      <div className="actions">
        <div className="inline">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExportCsv}
            disabled={csvBusy}
          >
            {csvBusy ? <span className="spinner" /> : null}
            {csvBusy ? "Preparing CSV..." : "Export CSV"}
          </button>
          <span className="small muted">
            RFC 4180 CSV generated by /api/export/csv for ERP and spreadsheet import.
          </span>
        </div>
        {csvError && <div className="alert alert-error">{csvError}</div>}

        <div className="stack">
          <span className="section-title">Webhook push</span>
          <div className="webhook-grid">
            <div className="field">
              <label className="field-label" htmlFor="webhook-url">
                Webhook URL
              </label>
              <input
                id="webhook-url"
                className="input input-mono"
                type="url"
                placeholder="https://webhook.site/your-unique-id"
                value={webhookUrl}
                onChange={(event) => setWebhookUrl(event.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="webhook-header-name">
                Optional secret header
              </label>
              <div className="inline" style={{ flexWrap: "nowrap" }}>
                <input
                  id="webhook-header-name"
                  className="input input-mono"
                  type="text"
                  placeholder="X-Signature"
                  value={headerName}
                  onChange={(event) => setHeaderName(event.target.value)}
                />
                <input
                  className="input input-mono"
                  type="text"
                  placeholder="value"
                  value={headerValue}
                  onChange={(event) => setHeaderValue(event.target.value)}
                  aria-label="Secret header value"
                />
              </div>
            </div>
          </div>
          <div className="inline">
            <button
              type="button"
              className="btn btn-accent"
              onClick={handleSendWebhook}
              disabled={webhookBusy || !webhookUrl.trim()}
            >
              {webhookBusy ? <span className="spinner" /> : null}
              {webhookBusy ? "Sending..." : "Send Webhook POST"}
            </button>
            <span className="small muted">
              HTTPS only. Private and loopback targets are blocked by the server.
            </span>
          </div>
          {webhookError && <div className="alert alert-error">{webhookError}</div>}

          {delivery && (
            <div className="delivery-log">
              <div className="delivery-head">
                <span className={delivery.delivered ? "badge badge-ok" : "badge badge-bad"}>
                  {delivery.delivered ? "Delivered" : "Not delivered"}
                </span>
                <span className="mono">
                  HTTP {delivery.status_code === null ? "n/a" : delivery.status_code}
                </span>
                <span className="mono">{delivery.latency_ms} ms</span>
                {delivery.error && <span className="mono">{delivery.error}</span>}
              </div>
              {Object.keys(delivery.response_headers).length > 0 && (
                <pre className="delivery-body">
                  {Object.entries(delivery.response_headers)
                    .map(([key, value]) => `${key}: ${value}`)
                    .join("\n")}
                </pre>
              )}
              <pre className="delivery-body">
                {delivery.response_body_preview || "(empty response body)"}
              </pre>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
