export const ENDPOINT_CONFIG = Object.freeze({
  defaultUrl: "http://127.0.0.1:47821",
  legacyDefaultUrl: "http://127.0.0.1:8080",
  defaultWgPort: 51820,
  statusPath: "/status",
  confPath: "/MapleSprint.conf",
  wsPath: "/ws",
  probeIntervalMs: 5000,
  minReconnectMs: 1500,
  maxReconnectMs: 15000,
});

/** Returns a WireGuard-legal unique filename (<=15 chars, [a-z0-9_], zero spaces/parens). */
export function buildWireGuardConfFilename(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `ms_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.conf`;
}

export type EndpointUrlResult =
  | { ok: true; httpBase: string; wsUrl: string }
  | { ok: false; error: string };

export interface EndpointStatusPayload {
  ok?: boolean;
  version?: string;
  commit?: string;
  mode?: string;
  wg_port?: number;
  wg_handshake?: boolean;
  wg_handshake_age_sec?: number;
  wg_rx_bytes?: number;
  wg_tx_bytes?: number;
  active_flows?: number;
  outbound_ip?: string;
  packets_relayed?: number;
}

/** Compares semver strings like "v1.2.0" vs "v1.1.9". Returns -1 if a < b, 0 if equal, 1 if a > b. */
export function compareSemver(a: string | null | undefined, b: string | null | undefined): number {
  const parse = (v: string | null | undefined): [number, number, number] | null => {
    const m = String(v || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/** Fetches the latest published relay version manifest hosted alongside the HUD on GitHub Pages. */
export async function fetchLatestRelayVersion(): Promise<{ version: string; commit: string } | null> {
  try {
    const res = await fetch("./relay-version.json", { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as { version?: string; commit?: string };
    if (typeof data.version === "string" && data.version.trim()) {
      return { version: data.version.trim(), commit: String(data.commit || "").trim() };
    }
    return null;
  } catch {
    return null;
  }
}

export type EndpointProbeResult =
  | { ok: true; invalid: false; error: null; status: EndpointStatusPayload }
  | { ok: false; invalid: boolean; error: string; status: null };

export interface EndpointClientHandlers {
  onOpen(): void;
  onClose(): void;
  onError(reason: string): void;
  onMessage(rawData: string): void;
}

/**
 * Validates and normalizes an endpoint HTTP(S) base URL and computes its matching WebSocket URL.
 * Rejects non-HTTP(S) schemes (e.g. javascript:, file:) or malformed URLs.
 */
export function sanitizeEndpointUrl(raw: string, wsPath: string = ENDPOINT_CONFIG.wsPath): EndpointUrlResult {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Endpoint URL is required" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid endpoint URL syntax" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Endpoint URL must use http:// or https://" };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "Endpoint URL is missing a hostname" };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const httpBase = `${parsed.origin}${cleanPath}`;
  const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
  const cleanWsPath = wsPath.startsWith("/") ? wsPath : `/${wsPath}`;
  return {
    ok: true,
    httpBase,
    wsUrl: `${wsProto}//${parsed.host}${cleanPath}${cleanWsPath}`,
  };
}

/** Queries the local relay /status endpoint and returns typed health metadata. */
export async function probeEndpoint(rawBaseUrl: string): Promise<EndpointProbeResult> {
  const check = sanitizeEndpointUrl(rawBaseUrl);
  if (!check.ok) {
    return { ok: false, invalid: true, error: check.error, status: null };
  }
  try {
    const res = await fetch(`${check.httpBase}${ENDPOINT_CONFIG.statusPath}`, { cache: "no-store" });
    if (!res.ok) {
      return { ok: false, invalid: false, error: `HTTP ${res.status}`, status: null };
    }
    const status = (await res.json()) as EndpointStatusPayload;
    return { ok: true, invalid: false, error: null, status };
  } catch (err) {
    return {
      ok: false,
      invalid: false,
      error: err instanceof Error ? err.message : "Unreachable",
      status: null,
    };
  }
}

function randomWireGuardKeyB64(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  bytes[0] &= 248;
  bytes[31] = (bytes[31] & 127) | 64;
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** Fetches MapleSprint.conf from the running endpoint relay, or builds a valid WireGuard template. */
export async function fetchWireGuardConf(
  rawBaseUrl: string,
  fallbackWgPort: number = ENDPOINT_CONFIG.defaultWgPort
): Promise<string> {
  const check = sanitizeEndpointUrl(rawBaseUrl);
  if (check.ok) {
    try {
      const res = await fetch(`${check.httpBase}${ENDPOINT_CONFIG.confPath}`);
      if (res.ok) return await res.text();
    } catch {}
  }
  const port = Number.isInteger(fallbackWgPort) && fallbackWgPort > 0 ? fallbackWgPort : ENDPOINT_CONFIG.defaultWgPort;
  const clientPriv = randomWireGuardKeyB64();
  const peerPub = randomWireGuardKeyB64();
  return [
    "[Interface]",
    `PrivateKey = ${clientPriv}`,
    "Address = 10.66.66.2/32",
    "",
    "[Peer]",
    `PublicKey = ${peerPub}`,
    `Endpoint = 127.0.0.1:${port}`,
    "AllowedIPs = 158.115.192.0/19, 35.160.0.0/13, 166.117.0.0/16",
    "PersistentKeepalive = 25",
    "",
  ].join("\n");
}

/** Manages the resilient WebSocket link to the endpoint relay with sanitized URLs and backoff. */
export class EndpointClient {
  private readonly handlers: EndpointClientHandlers;
  private readonly config: typeof ENDPOINT_CONFIG;
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectDelayMs: number;
  private lastRawUrl = "";

  constructor(handlers: EndpointClientHandlers, config: typeof ENDPOINT_CONFIG = ENDPOINT_CONFIG) {
    this.handlers = handlers;
    this.config = config;
    this.reconnectDelayMs = config.minReconnectMs;
  }

  public isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public connect(rawUrl: string): boolean {
    this.lastRawUrl = rawUrl;
    const validated = sanitizeEndpointUrl(rawUrl, this.config.wsPath);
    if (!validated.ok) {
      this.handlers.onError(validated.error);
      return false;
    }

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
    }

    try {
      this.ws = new WebSocket(validated.wsUrl);
    } catch {
      this.handlers.onError("Failed to open WebSocket connection");
      return false;
    }

    this.ws.onopen = () => {
      this.reconnectDelayMs = this.config.minReconnectMs;
      this.handlers.onOpen();
    };
    this.ws.onerror = () => {
      this.handlers.onError("Connection error");
    };
    this.ws.onclose = () => {
      this.handlers.onClose();
      this.scheduleReconnect();
    };
    this.ws.onmessage = (e: MessageEvent) => {
      if (typeof e.data === "string") this.handlers.onMessage(e.data);
    };
    return true;
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || !this.lastRawUrl) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, this.config.maxReconnectMs);
      this.connect(this.lastRawUrl);
    }, this.reconnectDelayMs);
  }
}
