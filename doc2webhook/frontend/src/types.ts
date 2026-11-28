/**
 * Types mirroring backend/app/schemas.py and backend/app/routes.py exactly.
 */

export type DocumentType = "invoice" | "contract";

export type ExtractionMode = "demo_replay" | "live_byok";

export type RetryStatus = "passed" | "json_error" | "validation_error" | "upstream_error";

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export interface InvoiceExtraction {
  document_type: "invoice";
  invoice_number: string;
  vendor_name: string;
  vendor_address: string | null;
  client_name: string;
  issue_date: string;
  due_date: string | null;
  currency: string;
  line_items: InvoiceLineItem[];
  subtotal: number;
  tax_amount: number;
  discount_amount: number;
  total_amount: number;
  payment_terms: string | null;
  math_check_passed: boolean;
  math_discrepancy_note: string | null;
}

export interface ContractParty {
  name: string;
  role: string;
  jurisdiction: string | null;
}

export interface ContractExtraction {
  document_type: "contract";
  contract_title: string;
  contract_type: string;
  effective_date: string | null;
  expiration_or_term: string | null;
  governing_law: string | null;
  parties: ContractParty[];
  payment_schedule: string | null;
  total_contract_value: number | null;
  currency: string | null;
  auto_renewal: boolean | null;
  termination_notice_days: number | null;
  key_obligations: string[];
  liability_cap: string | null;
  risk_flags: string[];
}

export type ExtractionData = InvoiceExtraction | ContractExtraction;

export interface RetryAttemptLog {
  attempt: number;
  status: RetryStatus;
  error_summary: string | null;
  latency_ms: number;
}

export interface ValidationSummary {
  valid: boolean;
  attempts: number;
  max_retries: number;
  retry_log: RetryAttemptLog[];
  warnings: string[];
}

export interface ExtractionTelemetry {
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  model: string;
}

export interface ExtractionResponse {
  mode: ExtractionMode;
  document_type: DocumentType;
  source_label: string;
  source_preview_text: string;
  source_image_data_uri: string | null;
  data: ExtractionData;
  validation: ValidationSummary;
  telemetry: ExtractionTelemetry;
}

/** GET /api/samples item shape. */
export interface SampleSummary {
  id: string;
  title: string;
  document_type: DocumentType;
  summary: string;
  char_count: number;
}

export interface SamplesResponse {
  samples: SampleSummary[];
}

/** POST /api/extract/sample request body. */
export interface SampleExtractRequest {
  sample_id: string;
}

/** POST /api/extract/url request body. */
export interface UrlExtractRequest {
  url: string;
  document_type: DocumentType;
  provider?: ByokProviderConfig | null;
}

/** POST /api/export/csv request body. */
export interface CsvExportRequest {
  document_type: DocumentType;
  data: ExtractionData;
}

/** POST /api/webhook/dispatch request body. */
export interface WebhookDispatchRequest {
  webhook_url: string;
  payload: Record<string, unknown>;
  custom_header_name?: string | null;
  custom_header_value?: string | null;
}

/** POST /api/webhook/dispatch response body. */
export interface WebhookDispatchResult {
  delivered: boolean;
  status_code: number | null;
  latency_ms: number;
  response_headers: Record<string, string>;
  response_body_preview: string;
  error: string | null;
}

/** BYOK provider configuration sent to the backend (api_key stays in request memory). */
export interface ByokProviderConfig {
  endpoint: string;
  model: string;
  api_key: string;
}

/** Client-side BYOK settings persisted in localStorage only. */
export interface ByokSettings {
  endpoint: string;
  model: string;
  apiKey: string;
}

export interface ProviderPreset {
  id: string;
  label: string;
  endpoint: string;
  model: string;
  note: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    endpoint: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
    note: "Vision-capable default for PDF, image, and URL extraction.",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    endpoint: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat",
    note: "Text-only models; use digital PDFs, URLs, or demo samples.",
  },
  {
    id: "mimo",
    label: "MiMo",
    endpoint: "https://api.xiaomimimo.com/v1/chat/completions",
    model: "mimo-v2.6-pro",
    note: "OpenAI-compatible endpoint with vision support.",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    model: "openai/gpt-4o-mini",
    note: "Routes to many upstream models behind one key.",
  },
];

export const DEFAULT_BYOK_SETTINGS: ByokSettings = {
  endpoint: PROVIDER_PRESETS[0].endpoint,
  model: PROVIDER_PRESETS[0].model,
  apiKey: "",
};

export const BYOK_STORAGE_KEY = "doc2webhook.byok.v1";
