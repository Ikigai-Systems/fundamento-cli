import { test, describe } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { putFile } from "../src/import_session.js";

describe("putFile", () => {
  // Serves one scripted response per request: a status code, or "reset" to drop the socket.
  async function withServer(responses, fn) {
    const received = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", c => chunks.push(c));
      req.on("end", () => {
        received.push(Buffer.concat(chunks).toString());
        const next = responses.shift();
        if (next === "reset") req.socket.destroy();
        else res.writeHead(next).end();
      });
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "funcli-")), "a.txt");
    fs.writeFileSync(file, "hello");
    try {
      return await fn(`http://127.0.0.1:${server.address().port}/upload?sig=1`, file, received);
    } finally {
      server.close();
    }
  }
  const opts = { backoffMs: 1 };

  test("uploads the file body", async () => {
    await withServer([200], async (url, file, received) => {
      await putFile(url, file, {}, opts);
      assert.deepStrictEqual(received, ["hello"]);
    });
  });

  test("retries a dropped connection", async () => {
    await withServer(["reset", 200], async (url, file, received) => {
      await putFile(url, file, {}, opts);
      assert.strictEqual(received.length, 2);
    });
  });

  test("retries a server error", async () => {
    await withServer([503, 200], async (url, file, received) => {
      await putFile(url, file, {}, opts);
      assert.strictEqual(received.length, 2);
    });
  });

  test("gives up after three attempts", async () => {
    await withServer([503, 503, 503, 200], async (url, file, received) => {
      await assert.rejects(putFile(url, file, {}, opts), /HTTP 503/);
      assert.strictEqual(received.length, 3);
    });
  });

  test("does not retry a client error", async () => {
    await withServer([403, 200], async (url, file, received) => {
      await assert.rejects(putFile(url, file, {}, opts), /HTTP 403/);
      assert.strictEqual(received.length, 1);
    });
  });
});
