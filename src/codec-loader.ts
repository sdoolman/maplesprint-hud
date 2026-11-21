import type { CodecModule, MapleDecoderContract, TelemetryEvent } from "./types.js";

export type CodecState =
  | { ready: false; statusLabel: "Standby"; decoder: null }
  | { ready: true; statusLabel: "Ready"; sourceUrl: string; decoder: MapleDecoderContract };

/** Runtime type guard validating dynamically imported external codec/WASM modules. */
export function isCodecModule(mod: unknown): mod is CodecModule {
  return (
    typeof mod === "object" &&
    mod !== null &&
    "MapleDecoder" in mod &&
    typeof (mod as Record<string, unknown>).MapleDecoder === "function"
  );
}

/**
 * Safely loads the external private codec ES/WASM module across candidate URLs
 * without coupling public HUD code to decoder internals.
 */
export class CodecLoader {
  public state: CodecState = { ready: false, statusLabel: "Standby", decoder: null };

  public async load(candidates: readonly string[]): Promise<CodecState> {
    for (const url of candidates) {
      try {
        const mod: unknown = await import(url);
        if (!isCodecModule(mod)) continue;
        this.state = {
          ready: true,
          statusLabel: "Ready",
          sourceUrl: url,
          decoder: new mod.MapleDecoder(),
        };
        return this.state;
      } catch {
        // Try next candidate
      }
    }
    this.state = { ready: false, statusLabel: "Standby", decoder: null };
    return this.state;
  }

  public feedChunk(flow: string, seq: number, payload: Uint8Array): TelemetryEvent[] {
    if (!this.state.ready) return [];
    const events = this.state.decoder.feedChunk(flow, seq, payload);
    return Array.isArray(events) ? events : [];
  }

  public reset(): void {
    if (this.state.ready && typeof this.state.decoder.reset === "function") {
      this.state.decoder.reset();
    }
  }
}
