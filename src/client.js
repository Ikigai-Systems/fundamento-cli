import axios from "axios";
import crypto from "crypto";
import FormData from "form-data";
import fs from "fs";

const API = "/api/v2";
const MAX_RATE_LIMIT_RETRIES = 5;
const MAX_RETRY_WAIT_SECONDS = 60;

// Client for the Fundamento REST API v2. Lists come back as { data, next_cursor }; the list
// methods here follow the cursor and return everything. Errors are RFC 9457 problems.
export class FundamentoClient {
  constructor(config) {
    this.config = config;
    this.axios = axios.create({
      baseURL: config.baseUrl,
      headers: {
        "Authorization": `Bearer ${config.apiKey}`,
        "Content-Type": "application/json"
      }
    });

    this.axios.interceptors.response.use(
      response => response,
      error => this.#handleError(error)
    );
  }

  async whoami() {
    const response = await this.axios.get(`${API}/me`);
    return response.data;
  }

  async listSpaces({ archived = false } = {}) {
    return this.#listAll(`${API}/spaces`, { archived: archived ? "true" : undefined });
  }

  // With its document tree, which the CLI prints.
  async getSpace(id) {
    const response = await this.axios.get(`${API}/spaces/${id}`, { params: { include: "documents" } });
    return response.data;
  }

  async createSpace({ name, accessMode }) {
    const response = await this.axios.post(`${API}/spaces`, withoutUndefined({ name, access_mode: accessMode }), idempotent());
    return response.data;
  }

  async archiveSpace(id) {
    return this.#updateSpace(id, { archived: true });
  }

  async unarchiveSpace(id) {
    return this.#updateSpace(id, { archived: false });
  }

  async listDocuments(spaceId) {
    return this.#listAll(`${API}/documents`, { space_id: spaceId });
  }

  // One page; pass the next_cursor of the previous one to continue.
  async search({ query, types, tags, spaceId, updatedAfter, updatedBefore, limit, cursor } = {}) {
    const response = await this.axios.get(`${API}/search`, {
      params: {
        query,
        object_types: types?.length ? types.join(",") : undefined,
        tags: tags?.length ? tags.join(",") : undefined,
        space_id: spaceId,
        updated_after: updatedAfter,
        updated_before: updatedBefore,
        limit,
        cursor
      }
    });
    return response.data;
  }

  // The document as JSON (the default), or as { markdown, syncVersion } for "markdown".
  // `live` reads what the editor has (the default for someone who can edit), `saved` the latest
  // saved version; either way the answer says which it was. Only live content has a sync_version,
  // which replacing the content must send back (see updateDocument).
  async getDocument(id, format = "json", { frontmatter = false, blockIds = false, source } = {}) {
    const params = withoutUndefined({
      source,
      frontmatter: frontmatter ? "true" : undefined,
      block_ids: blockIds ? undefined : "false"
    });

    if (format === "json") {
      const response = await this.axios.get(`${API}/documents/${id}`, { params });
      return response.data;
    }

    const response = await this.axios.get(`${API}/documents/${id}`, { params, headers: { Accept: "text/markdown" }, responseType: "text" });
    const syncVersion = response.headers["sync-version"];
    return { markdown: response.data, syncVersion: syncVersion === undefined ? null : Number(syncVersion) };
  }

  async createDocument(spaceId, { title, icon, color, markdown, parentDocumentId, file }) {
    if (file) {
      const formData = new FormData();
      formData.append("space_id", spaceId);
      formData.append("file", fs.createReadStream(file));
      if (title) formData.append("title", title);
      if (icon) formData.append("icon", icon);
      if (color) formData.append("color", color);
      if (parentDocumentId) formData.append("parent_id", parentDocumentId);

      const response = await this.axios.post(`${API}/documents`, formData, {
        headers: { ...formData.getHeaders(), "Idempotency-Key": crypto.randomUUID() }
      });
      return response.data;
    }

    const response = await this.axios.post(`${API}/documents`, withoutUndefined({
      space_id: spaceId, title, icon, color, markdown, parent_id: parentDocumentId
    }), idempotent());
    return response.data;
  }

  // Any of title, icon, color and markdown; the ones left undefined stay as they are. An icon or
  // color of "" removes it. Replacing the content needs the sync_version it was read at: a stale
  // one is refused, naming the current one.
  async updateDocument(id, { title, icon, color, markdown, syncVersion }) {
    const response = await this.axios.patch(`${API}/documents/${id}`, withoutUndefined({
      title, icon, color, markdown, sync_version: syncVersion
    }));
    return response.data;
  }

  async getAttachment(id) {
    const response = await this.axios.get(`${API}/attachments/${id}`);
    return response.data;
  }

  // Streams the file to +destination+. The API redirects to a short-lived signed URL for files in
  // object storage; the token is not sent there.
  async downloadAttachment(id, destination) {
    const first = await this.axios.get(`${API}/attachments/${id}/content`, {
      responseType: "stream", maxRedirects: 0, validateStatus: status => status === 200 || status === 302
    });

    let stream = first.data;
    if (first.status === 302) {
      first.data.destroy();
      const redirected = await axios.get(first.headers.location, { responseType: "stream" });
      stream = redirected.data;
    }

    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(destination);
      stream.pipe(out);
      out.on("finish", resolve);
      out.on("error", reject);
      stream.on("error", reject);
    });
  }

  // The answer carries `embed`, the Markdown that shows the file in the document.
  async uploadAttachment(documentId, file) {
    const formData = new FormData();
    formData.append("document_id", documentId);
    formData.append("file", fs.createReadStream(file));

    const response = await this.axios.post(`${API}/attachments`, formData, {
      headers: { ...formData.getHeaders(), "Idempotency-Key": crypto.randomUUID() }
    });
    return response.data;
  }

  async listTables({ spaceId, name } = {}) {
    return this.#listAll(`${API}/tables`, { space_id: spaceId, name });
  }

  async getTable(id) {
    const response = await this.axios.get(`${API}/tables/${id}`);
    return response.data;
  }

  async listTableRows(id, { evaluate = true } = {}) {
    return this.#listAll(`${API}/tables/${id}/rows`, { evaluate: evaluate ? undefined : "false" });
  }

  // Any of name, icon and color; an icon or color of "" removes it.
  async updateTable(id, { name, icon, color }) {
    const response = await this.axios.patch(`${API}/tables/${id}`, withoutUndefined({ name, icon, color }));
    return response.data;
  }

  async listUsers({ query } = {}) {
    return this.#listAll(`${API}/users`, { q: query });
  }

  async createImportSession({ spaceId, sourceFormat = "generic", settings = {} }) {
    const response = await this.axios.post(`${API}/import_sessions`, {
      space_id: spaceId,
      source_format: sourceFormat,
      settings
    }, idempotent());
    return response.data;
  }

  // Registers files ({ relative_path, checksum, file_size }) and answers where to upload each.
  async registerFiles(sessionId, files) {
    const response = await this.axios.post(`${API}/import_sessions/${sessionId}/files`, { files });
    return response.data.data;
  }

  async markFileUploaded(sessionId, fileId) {
    const response = await this.axios.post(`${API}/import_sessions/${sessionId}/files/${fileId}/complete`);
    return response.data;
  }

  async startProcessing(sessionId) {
    const response = await this.axios.post(`${API}/import_sessions/${sessionId}/start`, undefined, idempotent());
    return response.data;
  }

  async getImportSession(sessionId) {
    const response = await this.axios.get(`${API}/import_sessions/${sessionId}`);
    return response.data;
  }

  async listImportFiles(sessionId) {
    return this.#listAll(`${API}/import_sessions/${sessionId}/files`);
  }

  async cancelImportSession(sessionId) {
    await this.axios.delete(`${API}/import_sessions/${sessionId}`);
  }

  async retryImportSession(sessionId) {
    const response = await this.axios.post(`${API}/import_sessions/${sessionId}/retry`, undefined, idempotent());
    return response.data;
  }

  // A formula that fails is an error (422), not a result.
  async evalFormula(formula, spaceId) {
    const response = await this.axios.post(`${API}/formulas/eval`, withoutUndefined({ formula, space_id: spaceId }));
    return response.data;
  }

  async #updateSpace(id, attributes) {
    const response = await this.axios.patch(`${API}/spaces/${id}`, attributes);
    return response.data;
  }

  // Every page of a list, following the cursor.
  async #listAll(url, params = {}) {
    const items = [];
    let cursor;
    do {
      const response = await this.axios.get(url, { params: withoutUndefined({ ...params, limit: 100, cursor }) });
      items.push(...response.data.data);
      cursor = response.data.next_cursor;
    } while (cursor);
    return items;
  }

  // A 429 is waited out as the server says (Retry-After) and tried again, with the same
  // Idempotency-Key, so a create is never done twice. Any other error becomes a message.
  async #handleError(error) {
    const response = error.response;
    if (!response) throw error;

    const config = error.config;
    // A multipart body is a stream that has been read; it can't be sent again.
    if (response.status === 429 && config && !(config.data instanceof FormData) && (config.rateLimitRetries || 0) < MAX_RATE_LIMIT_RETRIES) {
      config.rateLimitRetries = (config.rateLimitRetries || 0) + 1;
      const retryAfter = Number(response.headers?.["retry-after"]);
      const seconds = Math.min(Number.isFinite(retryAfter) ? retryAfter : config.rateLimitRetries, MAX_RETRY_WAIT_SECONDS);
      await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      return this.axios.request(config);
    }

    throw new Error(`API Error (${response.status}): ${problemMessage(response)}`);
  }
}

// A problem has `detail`; a validation failure also lists the errors by field, and a stale update
// says which sync_version is current.
function problemMessage(response) {
  const data = typeof response.data === "string" ? parseJson(response.data) : response.data;
  const message = data?.detail || data?.title || data?.message || response.statusText;
  const errors = errorMessages(data?.errors);
  const current = data?.current_sync_version;

  return [message, errors && errors !== message ? errors : null, current !== undefined ? `current sync_version: ${current}` : null]
    .filter(Boolean).join(" — ");
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// Validation errors come as an object of messages keyed by field.
function errorMessages(errors) {
  if (Array.isArray(errors)) return errors.join(", ");
  if (errors && typeof errors === "object") return Object.values(errors).flat().join(", ");
  return null;
}

// New resources carry an Idempotency-Key, so a retry (a dropped connection, a 429) never makes two.
function idempotent() {
  return { headers: { "Idempotency-Key": crypto.randomUUID() } };
}

function withoutUndefined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}
