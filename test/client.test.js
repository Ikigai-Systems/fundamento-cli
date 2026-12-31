import { test, describe } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { FundamentoClient } from "../src/client.js";
import { Config } from "../src/config.js";

// A client whose HTTP calls are answered by +respond+, so the interceptors still run. Every request
// is recorded: { method, url, params, data, headers }. +respond+ gets that record and returns
// { status, data, headers }.
function clientAnswering(respond) {
  const client = new FundamentoClient(new Config({ apiKey: "test-key" }));
  const requests = [];

  client.axios.defaults.adapter = async (config) => {
    const request = {
      method: config.method,
      url: config.url,
      params: config.params,
      data: typeof config.data === "string" ? JSON.parse(config.data) : config.data,
      headers: config.headers
    };
    requests.push(request);

    const { status = 200, data = {}, headers = {} } = await respond(request, requests.length);
    const response = { status, statusText: String(status), data, headers, config, request: {} };
    if (status >= 400) {
      const error = new Error(`Request failed with status code ${status}`);
      error.config = config;
      error.response = response;
      throw error;
    }
    return response;
  };

  return { client, requests };
}

function problem(status, extra = {}) {
  return { status, data: { type: "https://fundamento.cloud/problems/x", title: "Problem", status, detail: "Something is wrong.", request_id: "r1", ...extra }, headers: {} };
}

describe("FundamentoClient setup", () => {
  test("is instantiated with config, sends the token and uses the base URL", () => {
    const client = new FundamentoClient(new Config({ apiKey: "test-key", baseUrl: "http://localhost:3000" }));

    assert.strictEqual(client.config.apiKey, "test-key");
    assert.strictEqual(client.axios.defaults.headers["Authorization"], "Bearer test-key");
    assert.strictEqual(client.axios.defaults.baseURL, "http://localhost:3000");
  });

  test("talks to API v2 only", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { data: [], next_cursor: null } }));

    await client.whoami();
    await client.listSpaces();
    await client.listDocuments("s1");
    await client.search({ query: "x" });

    for (const request of requests) {
      assert.ok(request.url.startsWith("/api/v2/"), `${request.url} is not under /api/v2`);
    }
  });
});

describe("lists", () => {
  test("follows next_cursor to the end and returns every item", async () => {
    const { client, requests } = clientAnswering((request, count) => ({
      data: count === 1 ? { data: [{ id: "a" }, { id: "b" }], next_cursor: "c1" } : { data: [{ id: "c" }], next_cursor: null }
    }));

    const spaces = await client.listSpaces();

    assert.deepStrictEqual(spaces.map(space => space.id), ["a", "b", "c"]);
    assert.strictEqual(requests.length, 2);
    assert.strictEqual(requests[0].params.cursor, undefined);
    assert.strictEqual(requests[1].params.cursor, "c1");
    assert.strictEqual(requests[0].params.limit, 100);
  });

  test("filters documents by space, tables by space and name, users by query", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { data: [], next_cursor: null } }));

    await client.listDocuments("space123");
    await client.listTables({ spaceId: "space123", name: "Projects" });
    await client.listUsers({ query: "ste" });
    await client.listSpaces({ archived: true });

    assert.strictEqual(requests[0].params.space_id, "space123");
    assert.deepStrictEqual([requests[1].params.space_id, requests[1].params.name], ["space123", "Projects"]);
    assert.strictEqual(requests[2].params.q, "ste");
    assert.strictEqual(requests[3].params.archived, "true");
  });
});

describe("spaces", () => {
  test("createSpace sends a flat body and an Idempotency-Key", async () => {
    const { client, requests } = clientAnswering(() => ({ status: 201, data: { id: "s1" } }));

    await client.createSpace({ name: "Test Space", accessMode: "public" });

    assert.strictEqual(requests[0].url, "/api/v2/spaces");
    assert.deepStrictEqual(requests[0].data, { name: "Test Space", access_mode: "public" });
    assert.match(requests[0].headers["Idempotency-Key"], /^[0-9a-f-]{36}$/);
  });

  test("getSpace asks for the document tree", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { id: "s1", documents: [] } }));

    await client.getSpace("s1");

    assert.strictEqual(requests[0].url, "/api/v2/spaces/s1");
    assert.deepStrictEqual(requests[0].params, { include: "documents" });
  });

  test("archiving and unarchiving are a PATCH of archived", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { id: "s1" } }));

    await client.archiveSpace("s1");
    await client.unarchiveSpace("s1");

    assert.deepStrictEqual(requests.map(r => [r.method, r.url, r.data]), [
      ["patch", "/api/v2/spaces/s1", { archived: true }],
      ["patch", "/api/v2/spaces/s1", { archived: false }]
    ]);
  });
});

describe("documents", () => {
  test("createDocument sends a flat body with the space and parent in it", async () => {
    const { client, requests } = clientAnswering(() => ({ status: 201, data: { id: "d1" } }));

    await client.createDocument("space123", { title: "Test Document", markdown: "# Hello", parentDocumentId: "parent123", icon: "🗺️", color: "teal" });

    assert.strictEqual(requests[0].url, "/api/v2/documents");
    assert.deepStrictEqual(requests[0].data, {
      space_id: "space123", title: "Test Document", markdown: "# Hello", parent_id: "parent123", icon: "🗺️", color: "teal"
    });
    assert.ok(requests[0].headers["Idempotency-Key"]);
  });

  test("createDocument with a file sends multipart with flat fields", async () => {
    const received = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", chunk => chunks.push(chunk));
      req.on("end", () => {
        received.push({ url: req.url, type: req.headers["content-type"], key: req.headers["idempotency-key"], body: Buffer.concat(chunks).toString("latin1") });
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "d1" }));
      });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "funcli-")), "notes.docx");
    fs.writeFileSync(file, "not really a docx");

    try {
      const client = new FundamentoClient(new Config({ apiKey: "test-key", baseUrl: `http://127.0.0.1:${server.address().port}` }));
      await client.createDocument("space123", { title: "From file", parentDocumentId: "parent123", file });
    } finally {
      server.close();
    }

    assert.strictEqual(received[0].url, "/api/v2/documents");
    assert.match(received[0].type, /^multipart\/form-data/);
    assert.ok(received[0].key);
    for (const field of ["space_id", "title", "parent_id", "file"]) {
      assert.ok(received[0].body.includes(`name="${field}"`), `expected a ${field} field`);
    }
    assert.ok(received[0].body.includes("not really a docx"));
  });

  test("updateDocument sends only the fields given, flat, with the sync_version", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { id: "d1" } }));

    await client.updateDocument("doc123", { markdown: "# Updated", syncVersion: 7 });
    await client.updateDocument("doc123", { title: "Renamed" });
    await client.updateDocument("doc123", { icon: "", color: "" });

    assert.deepStrictEqual(requests.map(r => r.data), [
      { markdown: "# Updated", sync_version: 7 },
      { title: "Renamed" },
      { icon: "", color: "" }
    ]);
    assert.strictEqual(requests[0].url, "/api/v2/documents/doc123");
  });

  test("getDocument as JSON is the envelope, without block ids unless asked", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { id: "d1", sync_version: 3, content: { format: "markdown", body: "x" } } }));

    const document = await client.getDocument("d1", "json");
    await client.getDocument("d1", "json", { blockIds: true, source: "saved_version" });

    assert.strictEqual(document.sync_version, 3);
    assert.deepStrictEqual(requests[0].params, { block_ids: "false" });
    assert.deepStrictEqual(requests[1].params, { source: "saved_version" });
  });

  test("getDocument as markdown asks for it and returns the sync_version of live content", async () => {
    const { client, requests } = clientAnswering(() => ({ data: "# Title", headers: { "sync-version": "12" } }));

    const read = await client.getDocument("d1", "markdown", { frontmatter: true });

    assert.deepStrictEqual(read, { markdown: "# Title", syncVersion: 12 });
    assert.strictEqual(requests[0].headers.Accept, "text/markdown");
    assert.deepStrictEqual(requests[0].params, { frontmatter: "true", block_ids: "false" });
  });

  test("getDocument as markdown has no sync_version for a saved version", async () => {
    const { client } = clientAnswering(() => ({ data: "# Title", headers: {} }));

    assert.deepStrictEqual(await client.getDocument("d1", "markdown"), { markdown: "# Title", syncVersion: null });
  });
});

describe("tables, formulas and search", () => {
  test("updateTable sends and clears the icon and color", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { id: "t1" } }));

    await client.updateTable("table123", { name: "Projects", icon: "📊", color: "teal" });
    await client.updateTable("table123", { icon: "", color: "" });

    assert.strictEqual(requests[0].url, "/api/v2/tables/table123");
    assert.deepStrictEqual(requests.map(r => r.data), [{ name: "Projects", icon: "📊", color: "teal" }, { icon: "", color: "" }]);
  });

  test("listTableRows asks for stored values only when told to", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { data: [{ id: "r1" }], next_cursor: null } }));

    await client.listTableRows("t1");
    await client.listTableRows("t1", { evaluate: false });

    assert.strictEqual(requests[0].url, "/api/v2/tables/t1/rows");
    assert.strictEqual(requests[0].params.evaluate, undefined);
    assert.strictEqual(requests[1].params.evaluate, "false");
  });

  test("evalFormula sends a flat body, with or without a space", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { result: 3, commands: [] } }));

    await client.evalFormula("1 + 2", "space123");
    await client.evalFormula("1 + 2", undefined);

    assert.strictEqual(requests[0].url, "/api/v2/formulas/eval");
    assert.deepStrictEqual(requests[0].data, { formula: "1 + 2", space_id: "space123" });
    assert.deepStrictEqual(requests[1].data, { formula: "1 + 2" });
  });

  test("search sends the filters as parameters, lists comma-separated, and continues with a cursor", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { data: [], next_cursor: null } }));

    await client.search({
      query: "roadmap", types: ["Document", "Table"], tags: ["#status/wip", "q1"], spaceId: "space123",
      updatedAfter: "2026-10-01", updatedBefore: "2026-10-31T12:00:00Z", limit: 10, cursor: "abc"
    });

    assert.strictEqual(requests[0].url, "/api/v2/search");
    assert.deepStrictEqual(requests[0].params, {
      query: "roadmap", object_types: "Document,Table", tags: "#status/wip,q1", space_id: "space123",
      updated_after: "2026-10-01", updated_before: "2026-10-31T12:00:00Z", limit: 10, cursor: "abc"
    });
  });

  test("search leaves empty lists out", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { data: [], next_cursor: null } }));

    await client.search({ query: "roadmap", types: [], tags: [] });

    assert.strictEqual(requests[0].params.object_types, undefined);
    assert.strictEqual(requests[0].params.tags, undefined);
  });
});

describe("import sessions", () => {
  test("follow the v2 flow: create, register, complete, start, retry, cancel", async () => {
    const { client, requests } = clientAnswering((request) => (request.url.endsWith("/files") && request.method === "post") ? { status: 201, data: { data: [{ id: "f1" }] } } : { data: {} });

    await client.createImportSession({ spaceId: "s1", sourceFormat: "obsidian" });
    const files = await client.registerFiles("sess1", [{ relative_path: "a.md", checksum: "x", file_size: 1 }]);
    await client.markFileUploaded("sess1", "f1");
    await client.startProcessing("sess1");
    await client.retryImportSession("sess1");
    await client.cancelImportSession("sess1");

    assert.deepStrictEqual(files, [{ id: "f1" }]);
    assert.deepStrictEqual(requests.map(r => [r.method, r.url]), [
      ["post", "/api/v2/import_sessions"],
      ["post", "/api/v2/import_sessions/sess1/files"],
      ["post", "/api/v2/import_sessions/sess1/files/f1/complete"],
      ["post", "/api/v2/import_sessions/sess1/start"],
      ["post", "/api/v2/import_sessions/sess1/retry"],
      ["delete", "/api/v2/import_sessions/sess1"]
    ]);
    assert.deepStrictEqual(requests[0].data, { space_id: "s1", source_format: "obsidian", settings: {} });
    assert.deepStrictEqual(requests[1].data, { files: [{ relative_path: "a.md", checksum: "x", file_size: 1 }] });
  });

  test("listImportFiles pages through the files", async () => {
    const { client, requests } = clientAnswering(() => ({ data: { data: [{ id: "f1" }], next_cursor: null } }));

    assert.deepStrictEqual(await client.listImportFiles("sess1"), [{ id: "f1" }]);
    assert.strictEqual(requests[0].url, "/api/v2/import_sessions/sess1/files");
  });
});

describe("errors", () => {
  test("report the problem's detail with the status", async () => {
    const { client } = clientAnswering(() => problem(404, { detail: "No such object, or you cannot see it." }));

    await assert.rejects(client.getSpace("nope"), { message: "API Error (404): No such object, or you cannot see it." });
  });

  test("add the validation errors keyed by field", async () => {
    const { client } = clientAnswering(() => problem(422, { detail: "Validation failed", errors: { name: ["can't be blank"], access_mode: ["is invalid"] } }));

    await assert.rejects(client.createSpace({ name: "" }), { message: "API Error (422): Validation failed — can't be blank, is invalid" });
  });

  test("name the current sync_version of a stale update", async () => {
    const { client } = clientAnswering(() => problem(409, { detail: "The document changed since you read it.", current_sync_version: 9 }));

    await assert.rejects(
      client.updateDocument("d1", { markdown: "x", syncVersion: 3 }),
      { message: "API Error (409): The document changed since you read it. — current sync_version: 9" }
    );
  });

  test("a failure with no body still says what happened", async () => {
    const { client } = clientAnswering(() => ({ status: 502, data: "", headers: {} }));

    await assert.rejects(client.whoami(), { message: /API Error \(502\)/ });
  });
});

describe("rate limits", () => {
  test("a 429 is waited out as Retry-After says and tried again, with the same Idempotency-Key", async () => {
    const { client, requests } = clientAnswering((request, count) => count < 3
      ? { status: 429, data: { detail: "Too many requests" }, headers: { "retry-after": "0" } }
      : { status: 201, data: { id: "s1" } });

    const space = await client.createSpace({ name: "Retried" });

    assert.strictEqual(space.id, "s1");
    assert.strictEqual(requests.length, 3);
    assert.strictEqual(new Set(requests.map(r => r.headers["Idempotency-Key"])).size, 1);
  });

  test("gives up after a few tries and reports the 429", async () => {
    const { client, requests } = clientAnswering(() => ({ status: 429, data: { detail: "Too many requests" }, headers: { "retry-after": "0" } }));

    await assert.rejects(client.whoami(), { message: "API Error (429): Too many requests" });
    assert.strictEqual(requests.length, 6);
  });
});

describe("attachments", () => {
  async function serve(handler) {
    const server = http.createServer(handler);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return { server, url: `http://127.0.0.1:${server.address().port}` };
  }

  test("downloadAttachment follows the redirect to the signed URL without sending the token there", async () => {
    const storageRequests = [];
    const storage = await serve((req, res) => {
      storageRequests.push(req.headers);
      res.writeHead(200, { "Content-Type": "application/pdf" });
      res.end("the file bytes");
    });
    const api = await serve((req, res) => {
      assert.strictEqual(req.url, "/api/v2/attachments/9/content");
      assert.strictEqual(req.headers.authorization, "Bearer test-key");
      res.writeHead(302, { Location: `${storage.url}/signed?token=abc` });
      res.end();
    });
    const destination = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "funcli-")), "out.pdf");

    try {
      const client = new FundamentoClient(new Config({ apiKey: "test-key", baseUrl: api.url }));
      await client.downloadAttachment("9", destination);
    } finally {
      api.server.close();
      storage.server.close();
    }

    assert.strictEqual(fs.readFileSync(destination, "utf8"), "the file bytes");
    assert.strictEqual(storageRequests.length, 1);
    assert.strictEqual(storageRequests[0].authorization, undefined);
  });

  test("downloadAttachment saves a file the API serves itself", async () => {
    const api = await serve((req, res) => {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end("served here");
    });
    const destination = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "funcli-")), "out.bin");

    try {
      await new FundamentoClient(new Config({ apiKey: "test-key", baseUrl: api.url })).downloadAttachment("9", destination);
    } finally {
      api.server.close();
    }

    assert.strictEqual(fs.readFileSync(destination, "utf8"), "served here");
  });

  test("uploadAttachment sends the document and the file as multipart and returns the embed", async () => {
    const received = [];
    const api = await serve((req, res) => {
      const chunks = [];
      req.on("data", chunk => chunks.push(chunk));
      req.on("end", () => {
        received.push({ url: req.url, body: Buffer.concat(chunks).toString("latin1"), key: req.headers["idempotency-key"] });
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "9", embed: "![diagram.png](attachment:9.png)" }));
      });
    });
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "funcli-")), "diagram.png");
    fs.writeFileSync(file, "png bytes");

    let attachment;
    try {
      attachment = await new FundamentoClient(new Config({ apiKey: "test-key", baseUrl: api.url })).uploadAttachment("doc1", file);
    } finally {
      api.server.close();
    }

    assert.strictEqual(attachment.embed, "![diagram.png](attachment:9.png)");
    assert.strictEqual(received[0].url, "/api/v2/attachments");
    assert.ok(received[0].key);
    assert.ok(received[0].body.includes('name="document_id"') && received[0].body.includes("doc1"));
    assert.ok(received[0].body.includes('name="file"') && received[0].body.includes("png bytes"));
  });
});
