/**
 * Checks the Datadog adapters run on a tracked file before creating it
 * remotely.
 */

/**
 * The ID of the first artifact whose `field` is `value`, or null when none
 * is.
 *
 * @param {Record<string, unknown>[]} artifacts
 * @param {string} field e.g. "title".
 * @param {string} value
 * @param {(artifact: any) => string} getId
 * @returns {string | null}
 */
export function findIdByField(artifacts, field, value, getId) {
  const match = artifacts.find((artifact) => {
    return artifact[field] === value;
  });

  return match ? getId(match) : null;
}

/**
 * Rejects a definition with fields Datadog sets itself, e.g. one copied from
 * another artifact's API response.
 *
 * @param {Record<string, unknown>} definition
 * @param {string[]} readOnlyFields
 * @throws {Error} Naming the read-only fields the definition has.
 */
export function assertNoReadOnlyFields(definition, readOnlyFields) {
  const presentFields = readOnlyFields.filter((field) => {
    return field in definition;
  });

  if (presentFields.length > 0) {
    throw new Error(
      `Remove ${presentFields.join(", ")} from the file: Datadog sets them.`
    );
  }
}
