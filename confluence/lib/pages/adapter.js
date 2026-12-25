import { markdownToAdf, adfToMarkdown } from "../markdown.js";
import { normalizeMarkdown } from "../markdown-normalization.js";
import { trimTrailingSlashes } from "../../../shared/url.js";
import { createTitledFetchPath } from "../../../shared/slug.js";

const PAGES_PATH = "synced";

const VERSION_MESSAGE = "Synced from markdown by tank";

const ROUND_TRIP_PROBLEM =
  "This markdown doesn't round-trip through Confluence's format: converting it there and back " +
  "produces different text, so sending it would silently change its content on Confluence.";

const ROUND_TRIP_FAILURE_MESSAGE = `${ROUND_TRIP_PROBLEM} Fix the file so a pull wouldn't change it, or use --force to push anyway.`;

const TITLE_HEADING_PATTERN = /^# +(\S.*?)[ \t]*(?:\n+|$)/;

const MISSING_TITLE_HEADING_MESSAGE =
  'Start the file with the page title as a "# " heading: it becomes the page title, and is left out of the page body.';

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function sortKeysDeep(value) {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => {
          return [
            key,
            sortKeysDeep(/** @type {Record<string, unknown>} */ (value)[key]),
          ];
        })
    );
  }

  return value;
}

/**
 * Normalizes `attrs='{...}'` JSON embedded in `<!-- adf:... -->` metadata
 * comments by sorting object keys, so comparing two otherwise-identical
 * markdown strings isn't tripped up by harmless key-order differences the
 * parser introduces when it rebuilds those attrs from scratch.
 *
 * @param {string} markdown
 */
function normalizeAdfCommentAttrs(markdown) {
  return markdown.replace(/attrs='(\{.*?\})'/g, (match, json) => {
    try {
      return `attrs='${JSON.stringify(sortKeysDeep(JSON.parse(json)))}'`;
    } catch {
      return match;
    }
  });
}

/**
 * Whether markdown survives the conversion to Confluence's format and back
 * unchanged. Strict on purpose: push and create run normalizeMarkdown first,
 * which already fixes harmless differences such as trailing newlines, so
 * what still differs here may be a real loss. To accept another harmless
 * difference, add it to normalizeMarkdown instead of relaxing this check.
 *
 * @param {string} markdown
 */
function isRoundTripSafe(markdown) {
  return (
    normalizeAdfCommentAttrs(adfToMarkdown(markdownToAdf(markdown))) ===
    normalizeAdfCommentAttrs(markdown)
  );
}

/**
 * Splits a new page's markdown into its title, from the leading "# "
 * heading, and the body below it. Confluence shows the title apart from the
 * body, so the heading is left out of the body.
 *
 * @param {string} markdown
 * @returns {{ title: string, body: string }}
 */
function splitTitleHeading(markdown) {
  const match = markdown.match(TITLE_HEADING_PATTERN);

  if (match === null) {
    throw new Error(MISSING_TITLE_HEADING_MESSAGE);
  }

  const body = markdown.slice(match[0].length);

  return { title: match[1], body };
}

/**
 * Plugs Confluence pages into the shared action engine (shared/actions/).
 * Files are markdown converted from the page's ADF body (see markdown.js),
 * named from the page title unless a file name is given on fetch.
 *
 * Pushing never renames a page: it sends the live page title, since the
 * manifest title is only a record for humans. Confluence also checks the
 * version server-side: an update must carry the live version number plus
 * one.
 *
 * Confluence assigns a new page's ID, so --create takes a file name. The
 * new file's leading "# " heading becomes the page title and is left out of
 * the page body, so create rewrites the file without it. Pages are created
 * in CONFLUENCE_SPACE_ID, under CONFLUENCE_PARENT_ID.
 *
 * @type {import("../../../shared/actions/adapter.js").AdapterDefinition<
 *   import("../confluence-client.js").ConfluenceClient>}
 */
export const pageAdapter = {
  kind: "page",
  label: "Confluence page",
  systemName: "Confluence",
  actions: ["fetch", "pull", "push", "create", "delete", "open"],
  allowsFileName: true,
  fileNameSuffix: ".md",
  assignsIdOnCreate: true,
  usageNote:
    'Its ID is the Confluence page ID. A new page\'s file starts with its title as a "# " heading.',

  // Fixes up formatting the ADF round trip would otherwise reject a push
  // or create over -- a bare URL, a loose table separator, a heading or
  // nested list missing its blank line -- even though none of it changes
  // what the page says. See normalizeMarkdown's doc comment for specifics.
  normalizeContent: normalizeMarkdown,

  buildOpenUrl(entry, { CONFLUENCE_BASE_URL }) {
    return `${trimTrailingSlashes(CONFLUENCE_BASE_URL)}/pages/viewpage.action?pageId=${encodeURIComponent(entry.id)}`;
  },

  async getRemote(client, id) {
    return client.getPage(id);
  },

  describeRemote(page) {
    return {
      title: page.title,
      remoteVersion: page.version.number,
      content: adfToMarkdown(JSON.parse(page.body.atlas_doc_format.value)),
    };
  },

  buildFetchPath: createTitledFetchPath(PAGES_PATH, ".md"),

  // Some markdown (e.g. macros serialized as raw ADF JSON, or a code
  // block's "wrap" flag) has no real round-trip support in the parser:
  // pushing it would silently replace it on Confluence with something a
  // later pull can't reconstruct.
  pushChecks: [
    {
      forceable: true,
      check({ content }) {
        return isRoundTripSafe(content) ? null : ROUND_TRIP_FAILURE_MESSAGE;
      },
    },
  ],

  async updateRemote(client, entry, content, liveRemote) {
    await client.updatePage(entry.id, {
      title: liveRemote.title,
      adf: markdownToAdf(content),
      currentVersionNumber: liveRemote.version.number,
      versionMessage: VERSION_MESSAGE,
    });

    // The update response isn't guaranteed to carry the ADF body, so read
    // the page back to describe it.
    return client.getPage(entry.id);
  },

  buildCreatePath({ fileName }) {
    return `${PAGES_PATH}/${fileName}.md`;
  },

  async findRemoteIdByContent(client, content) {
    return client.findPageIdByTitle(splitTitleHeading(content).title);
  },

  async createRemote(client, _id, content) {
    const { title, body } = splitTitleHeading(content);

    // Not forceable, since --create never takes --force.
    if (!isRoundTripSafe(body)) {
      throw new Error(
        `${ROUND_TRIP_PROBLEM} Fix the file so a pull wouldn't change it.`
      );
    }

    const createdPage = await client.createPage({
      title,
      adf: markdownToAdf(body),
    });

    // Read it back, as updateRemote does, for the ADF body.
    return client.getPage(createdPage.id);
  },

  getCreatedId(page) {
    return page.id;
  },

  async deleteRemote(client, id) {
    await client.deletePage(id);
  },
};
