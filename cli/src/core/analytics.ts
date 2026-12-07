/**
 * Legacy analytics facade for mcpx CLI.
 *
 * Kept as a thin wrapper so existing call sites (`capture`, `captureException`,
 * `shutdown`) do not change. All capture now goes through the single PostHog
 * client in `telemetry.ts`: one host, one opt-out check and one installation
 * ID. This module no longer creates a client or its own machine identifier.
 */
import {
  captureAnalyticsEvent,
  captureAnalyticsException,
  flushTelemetry,
  shutdownTelemetry
} from "./telemetry.js";

/**
 * Capture a named event with optional properties.
 * The call is a no-op when telemetry is not configured or opted out.
 */
export function capture(event: string, properties?: Record<string, unknown>): void {
  captureAnalyticsEvent(event, properties);
}

/**
 * Capture an unhandled exception.
 * The call is a no-op when telemetry is not configured or opted out.
 */
export function captureException(error: unknown, additionalProperties?: Record<string, unknown>): void {
  captureAnalyticsException(error, additionalProperties);
}

/**
 * Flush all pending events and shut down the shared PostHog client.
 * Must be awaited before the CLI process exits.
 */
export async function shutdown(): Promise<void> {
  // Flush while the client still accepts captures; shutdownTelemetry() also
  // drops the queue, which is correct for opt-out but would lose these events.
  await flushTelemetry(1_000);
  await shutdownTelemetry();
}
