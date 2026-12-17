import { trimTrailingSlashes } from "../../shared/url.js";

/**
 * Builds a Datadog web app URL from DATADOG_SITE, the bare site domain the
 * API client uses. The app's host isn't the API's: `datadoghq.com` is
 * served from `app.datadoghq.com`, while a site that already has a region
 * subdomain (`us3.datadoghq.com`, `ap1.datadoghq.com`, ...) is its own app
 * host.
 *
 * @param {string} site DATADOG_SITE, e.g. "datadoghq.com".
 * @param {string} pathAndQuery Starts with "/".
 * @returns {string}
 */
export function buildDatadogWebUrl(site, pathAndQuery) {
  const domain = trimTrailingSlashes(site);
  const hasRegionSubdomain = domain.split(".").length > 2;

  return `https://${hasRegionSubdomain ? domain : `app.${domain}`}${pathAndQuery}`;
}
