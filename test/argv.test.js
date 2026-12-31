import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import { protectIds, restoreId } from "../src/argv.js";

describe("ids that start with a dash", () => {
  it("protects a 10 character id and leaves options alone", () => {
    const out = protectIds(["node", "funcli", "spaces", "get", "-iF06MOrAc", "--json", "-t", "tok"]);
    assert.equal(restoreId(out[4]), "-iF06MOrAc");
    assert.notEqual(out[4], "-iF06MOrAc");
    assert.deepEqual(out.slice(5), ["--json", "-t", "tok"]);
  });

  it("never touches a long option, even a 10 character one", () => {
    assert.deepEqual(protectIds(["--base-url", "--sync-ver"]), ["--base-url", "--sync-ver"]);
  });

  it("restores arrays and ignores other values", () => {
    assert.deepEqual(restoreId(protectIds(["-aaaaaaaaaa".slice(0, 10)])), ["-aaaaaaaaa"]);
    assert.equal(restoreId("plain"), "plain");
    assert.equal(restoreId(3), 3);
  });

  it("requests the right document when the id starts with a dash, before and after an option", async () => {
    const seen = [];
    const server = http.createServer((req, res) => {
      seen.push(req.url);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "-iF06MOrAc", title: "Dashed", sync_version: 1, content: { format: "markdown", body: "# Hi" } }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const run = (args) => new Promise((resolve) => {
      execFile(process.execPath, ["bin/funcli.js", "--token", "x", "--base-url", base, ...args], (error, stdout, stderr) => resolve({ stdout, stderr }));
    });
    try {
      const result = await run(["documents", "get", "-iF06MOrAc", "--saved"]);
      assert.doesNotMatch(result.stderr, /unknown option/);
      assert.ok(seen.some((url) => url.startsWith("/api/v2/documents/-iF06MOrAc")), `requests: ${seen}`);
    } finally {
      server.close();
    }
  });
});
