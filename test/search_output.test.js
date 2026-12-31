import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";

const object = (id) => ({ id, object_type: "Document", title: `Roadmap ${id}`, tags: [], space_id: "s1", updated_at: "2026-12-31T00:00:00Z", mention: "" });

async function search(body) {
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    return await new Promise((resolve) => {
      execFile(process.execPath, ["bin/funcli.js", "--token", "x", "--base-url", base, "search", "roadmap"], { env: { ...process.env, NO_COLOR: "1" } }, (error, stdout, stderr) => resolve({ stdout, stderr }));
    });
  } finally {
    server.close();
  }
}

describe("search output", () => {
  it("says how many of the matches this page shows when there are more", async () => {
    const { stdout } = await search({ data: [object("a"), object("b")], next_cursor: "next", total: 5 });

    assert.match(stdout, /2 of 5 result\(s\), more with --cursor next/);
  });

  it("just counts the results when the page is all of them", async () => {
    const { stdout } = await search({ data: [object("a")], next_cursor: null, total: 1 });

    assert.match(stdout, /\b1 result\(s\)/);
    assert.doesNotMatch(stdout, /1 of 1/);
  });
});
