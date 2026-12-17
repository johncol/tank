/**
 * Strips trailing slashes from a configured base URL or domain, so it joins
 * cleanly with a path.
 * @param {string} value
 * @returns {string}
 */
export function trimTrailingSlashes(value) {
  return value.replace(/\/+$/, "");
}
