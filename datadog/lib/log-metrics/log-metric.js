import { hashContent } from "../../../shared/hash.js";
import { formatJson } from "../../../shared/json.js";

/**
 * Hashes a log-based metric's definition as Datadog returns it. Datadog's
 * log-based metrics API has no modified_at or version field, so this hash,
 * recorded in the manifest as `remoteVersion` at each sync, is the only way to
 * tell whether the metric changed in Datadog since then.
 *
 * @param {{ attributes: unknown }} metric
 */
export function hashLogMetric(metric) {
  return hashContent(formatJson(metric.attributes));
}

/** Datadog fixes `compute` (aggregation type, path, percentiles) at creation
 * and rejects any update to it, so a push must refuse a local change to it.
 * @param {{ compute?: unknown }} localAttributes
 * @param {{ compute?: unknown }} liveAttributes
 */
export function hasComputeChanged(localAttributes, liveAttributes) {
  return (
    JSON.stringify(localAttributes.compute) !==
    JSON.stringify(liveAttributes.compute)
  );
}
