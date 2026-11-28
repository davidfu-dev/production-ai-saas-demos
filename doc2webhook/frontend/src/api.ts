/**
 * Thin fetch wrapper around the FastAPI routes in backend/app/routes.py.
 */

import type {
  ByokProviderConfig,
  ByokSettings,
  CsvExportRequest,
  DocumentType,
  ExtractionData,
  ExtractionResponse,
  SamplesResponse,
  UrlExtractRequest,
  WebhookDispatchRequest,
  WebhookDispatchResult,
} from "./types";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function readError(response: Response): Promise<string> {
  const fallback = `Request failed with HTTP ${response.status}`;
  try {
    const text = await response.text();
    if (!text) {
      return fallback;
    }
    try {
      const parsed = JSON.parse(text) as { detail?: unknown };
      if (typeof parsed.detail === "string") {
        return parsed.detail;
      }
      if (parsed.detail !== undefined) {
        return JSON.stringify(parsed.detail);
      }
      return text;
    } catch {
      return text;
    }
  } catch {
    return fallback;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return (await response.json()) as T;
}

export function toProviderConfig(settings: ByokSettings): ByokProviderConfig | null {
  const apiKey = settings.apiKey.trim();
  if (!apiKey) {
    return null;
  }
  return {
    endpoint: settings.endpoint.trim(),
    model: settings.model.trim(),
    api_key: apiKey,
  };
}

export async function fetchSamples(): Promise<SamplesResponse> {
  return requestJson<SamplesResponse>("/api/samples");
}

export async function extractSample(sampleId: string): Promise<ExtractionResponse> {
  return requestJson<ExtractionResponse>("/api/extract/sample", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sample_id: sampleId }),
  });
}

export async function extractFile(
  file: File,
  documentType: DocumentType,
  provider: ByokProviderConfig | null,
): Promise<ExtractionResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("document_type", documentType);
  if (provider) {
    form.append("provider_json", JSON.stringify(provider));
  }
  return requestJson<ExtractionResponse>("/api/extract/file", {
    method: "POST",
    body: form,
  });
}

export async function extractUrl(
  url: string,
  documentType: DocumentType,
  provider: ByokProviderConfig | null,
): Promise<ExtractionResponse> {
  const body: UrlExtractRequest = { url, document_type: documentType, provider };
  return requestJson<ExtractionResponse>("/api/extract/url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function exportCsv(documentType: DocumentType, data: ExtractionData): Promise<Blob> {
  const body: CsvExportRequest = { document_type: documentType, data };
  const response = await fetch("/api/export/csv", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new ApiError(await readError(response), response.status);
  }
  return response.blob();
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export async function dispatchWebhook(
  payload: WebhookDispatchRequest,
): Promise<WebhookDispatchResult> {
  return requestJson<WebhookDispatchResult>("/api/webhook/dispatch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
