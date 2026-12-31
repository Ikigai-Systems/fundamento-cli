import { describe, it, before } from "node:test";
import assert from "node:assert";
import fs from "fs";
import os from "os";
import path from "path";
import { createTestClient, uniqueName, runCli } from "./helpers.js";

describe("documents", () => {
  let client;
  let testSpaceId;

  before(async () => {
    client = createTestClient();

    // Create a dedicated space for document tests
    const space = await client.createSpace({
      name: uniqueName("doc-tests"),
      accessMode: "private"
    });
    testSpaceId = space.id;
  });

  it("lists documents in a space", async () => {
    const documents = await client.listDocuments(testSpaceId);
    assert(Array.isArray(documents), "listDocuments should return an array");

    // New space may have a home document
    if (documents.length > 0) {
      const doc = documents[0];
      assert(typeof doc.id === "string", "document should have string id");
      assert(typeof doc.title === "string", "document should have title");
      assert(doc.created_at, "document should have created_at");
    }
  });

  it("creates a document from markdown", async () => {
    const title = uniqueName("doc");
    const markdown = "# Test Document\n\nCreated by integration test.";

    const doc = await client.createDocument(testSpaceId, { title, markdown });

    assert(typeof doc.id === "string", "created doc should have string id");
    assert(doc.id.length > 0, "id should not be empty");
    assert.strictEqual(doc.title, title);
    assert(doc.created_at, "should have created_at");
  });

  it("gets a document as markdown", async () => {
    const title = uniqueName("doc-get-md");
    const markdown = "# Markdown Test\n\nSome content here.";

    const created = await client.createDocument(testSpaceId, { title, markdown });
    const read = await client.getDocument(created.id, "markdown");
    const { syncVersion } = read;

    assert(typeof read.markdown === "string", "markdown response should be a string");
    assert(read.markdown.includes("Markdown Test"), "should contain the heading");
    assert(Number.isInteger(syncVersion), "the creator reads live content, which has a sync_version");
  });

  it("gets a document as json", async () => {
    const title = uniqueName("doc-get-json");
    const markdown = "# JSON Test\n\nContent.";

    const created = await client.createDocument(testSpaceId, { title, markdown });
    const doc = await client.getDocument(created.id, "json");

    assert(typeof doc.id === "string", "should have string id");
    assert.strictEqual(doc.title, title);
    assert.strictEqual(doc.source, "live");
    assert(Number.isInteger(doc.sync_version), "live content has a sync_version");
    assert.strictEqual(typeof doc.content.body, "string", "content is markdown by default");
  });

  it("updates a document", async () => {
    const title = uniqueName("doc-update");
    const created = await client.createDocument(testSpaceId, {
      title,
      markdown: "# Original\n\nOriginal content."
    });

    const { syncVersion } = await client.getDocument(created.id, "markdown");
    const updated = await client.updateDocument(created.id, {
      markdown: "# Updated\n\nNew content.",
      syncVersion
    });

    assert.strictEqual(updated.id, created.id);
    assert.strictEqual(updated.title, title);
    assert(updated.sync_version > syncVersion, "an update moves the sync_version");

    // Verify the content actually changed
    const { markdown } = await client.getDocument(created.id, "markdown");
    assert(markdown.includes("Updated"), "content should be updated");
  });

  it("refuses to replace content with a stale sync_version, and names the current one", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-stale"),
      markdown: "# Original"
    });
    const { syncVersion } = await client.getDocument(created.id, "markdown");
    await client.updateDocument(created.id, { markdown: "# Someone else's edit", syncVersion });

    await assert.rejects(
      client.updateDocument(created.id, { markdown: "# Mine", syncVersion }),
      /API Error \(409\).*current sync_version: \d+/
    );
    const { markdown } = await client.getDocument(created.id, "markdown");
    assert(markdown.includes("Someone else's edit"), "the stale write must not land");
  });

  it("requires a sync_version to replace the content", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-no-sync-version"),
      markdown: "# Original"
    });

    await assert.rejects(client.updateDocument(created.id, { markdown: "# New" }), /API Error \(422\)/);
  });

  it("replaces the content from the CLI with --sync-version, and refuses without it", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("cli-sync-version"),
      markdown: "# Original"
    });
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "funcli-")), "new.md");
    fs.writeFileSync(file, "# From the CLI\n");

    const refused = await runCli("documents", "update", created.id, file);
    assert.notStrictEqual(refused.exitCode, 0);
    assert(refused.stderr.includes("--sync-version"), "should say what is missing");

    const { syncVersion } = await client.getDocument(created.id, "markdown");
    const done = await runCli("documents", "update", created.id, file, "--sync-version", String(syncVersion));
    assert.strictEqual(done.exitCode, 0, done.stderr);

    const forced = await runCli("documents", "update", created.id, file, "--force");
    assert.strictEqual(forced.exitCode, 0, forced.stderr);

    const { markdown } = await client.getDocument(created.id, "markdown");
    assert(markdown.includes("From the CLI"));
  });

  it("uploads an attachment and reads it back", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-attachment"),
      markdown: "# With a file"
    });
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "funcli-")), "notes.txt");
    fs.writeFileSync(file, "attachment bytes");

    const attachment = await client.uploadAttachment(created.id, file);
    assert(attachment.embed.includes(`attachment:${attachment.id}`), "should give the embed Markdown");

    const shown = await client.getAttachment(attachment.id);
    assert.strictEqual(shown.name, "notes.txt");

    const downloaded = path.join(path.dirname(file), "downloaded.txt");
    await client.downloadAttachment(attachment.id, downloaded);
    assert.strictEqual(fs.readFileSync(downloaded, "utf8"), "attachment bytes");

    const { syncVersion } = await client.getDocument(created.id, "markdown");
    await client.updateDocument(created.id, { markdown: `# With a file\n\n${attachment.embed}\n`, syncVersion });
    const read = await client.getDocument(created.id, "json");
    assert(read.attachments.some(a => a.id === attachment.id), "the document should list the attachment it embeds");
  });

  it("renames a document and sets its icon without touching its content", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-rename"),
      icon: "🔥",
      markdown: "# Kept\n\nContent stays."
    });
    assert.deepStrictEqual(created.icon, { type: "emoji", value: "🔥" });

    const title = uniqueName("doc-renamed");
    const renamed = await client.updateDocument(created.id, { title, icon: "❄️" });

    assert.strictEqual(renamed.title, title);
    assert.deepStrictEqual(renamed.icon, { type: "emoji", value: "❄️" });
    const { markdown } = await client.getDocument(created.id, "markdown");
    assert(markdown.includes("Content stays"), "content should be unchanged");
  });

  // runCli leaves stdin open, so this also proves a rename doesn't wait on stdin.
  it("renames a document and removes its icon from the CLI", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("cli-rename"),
      icon: "🔥",
      markdown: "# Content"
    });

    const title = uniqueName("cli-renamed");
    const { stdout, exitCode } = await runCli("documents", "update", created.id, "--title", title, "--no-icon");
    assert.strictEqual(exitCode, 0);
    assert(stdout.includes(title), "should print the new title");

    const doc = await client.getDocument(created.id, "json");
    assert.strictEqual(doc.title, title);
    assert.strictEqual(doc.icon, null);
  });

  it("rejects an icon that isn't a single emoji", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-bad-icon"),
      markdown: "# Content"
    });

    await assert.rejects(
      client.updateDocument(created.id, { icon: "fire" }),
      /API Error \(422\)/
    );
  });

  it("sets a document's color on create and update, and removes it from the CLI", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-color"),
      color: "teal",
      markdown: "# Kept\n\nContent stays."
    });
    assert.strictEqual(created.color, "teal");

    const recolored = await client.updateDocument(created.id, { color: "indigo" });
    assert.strictEqual(recolored.color, "indigo");
    const { markdown } = await client.getDocument(created.id, "markdown");
    assert(markdown.includes("Content stays"), "content should be unchanged");

    const { exitCode } = await runCli("documents", "update", created.id, "--no-label-color");
    assert.strictEqual(exitCode, 0);
    assert.strictEqual((await client.getDocument(created.id, "json")).color, null);
  });

  it("rejects a color that isn't one of the eight", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-bad-color"),
      markdown: "# Content"
    });

    await assert.rejects(
      client.updateDocument(created.id, { color: "chartreuse" }),
      /API Error \(422\)/
    );
  });

  it("exports color and icon as frontmatter, which update reads back", async () => {
    const created = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-frontmatter"),
      icon: "🔥",
      color: "crimson",
      markdown: "# Body"
    });

    const plain = await client.getDocument(created.id, "markdown");
    assert(!plain.markdown.startsWith("---"), "no frontmatter unless asked for");

    const { markdown: exported } = await client.getDocument(created.id, "markdown", { frontmatter: true });
    assert(exported.includes("fundamento/color: crimson"), "should carry the color");

    const target = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-frontmatter-copy"),
      markdown: exported
    });
    assert.strictEqual(target.color, "crimson");
    assert.deepStrictEqual(target.icon, { type: "emoji", value: "🔥" });

    const other = await client.createDocument(testSpaceId, {
      title: uniqueName("doc-frontmatter-update"),
      markdown: "# Before"
    });
    const { syncVersion } = await client.getDocument(other.id, "markdown");
    const updated = await client.updateDocument(other.id, { markdown: exported, syncVersion });
    assert.strictEqual(updated.color, "crimson");
    assert.deepStrictEqual(updated.icon, { type: "emoji", value: "🔥" });
  });

  it("creates a nested document", async () => {
    const parentTitle = uniqueName("parent");
    const parent = await client.createDocument(testSpaceId, {
      title: parentTitle,
      markdown: "# Parent"
    });

    const childTitle = uniqueName("child");
    const child = await client.createDocument(testSpaceId, {
      title: childTitle,
      markdown: "# Child",
      parentDocumentId: parent.id
    });

    assert(typeof child.id === "string", "child should have string id");
    assert.strictEqual(child.title, childTitle);

    // Verify hierarchy via space
    const space = await client.getSpace(testSpaceId);
    const parentInTree = space.documents.find(d => d.id === parent.id);

    if (parentInTree) {
      assert(
        parentInTree.children && parentInTree.children.some(c => c.id === child.id),
        "child should appear under parent in hierarchy"
      );
    }
  });

  it("applies frontmatter tags when creating a document from the CLI", async () => {
    const title = uniqueName("cli-tags");
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "funcli-")), "doc.md");
    fs.writeFileSync(file, `---\ntitle: ${title}\ntags:\n  - cli/frontmatter\n---\n# Tagged\n`);

    const { stdout, exitCode } = await runCli("documents", "create", testSpaceId, file);
    assert.strictEqual(exitCode, 0);

    const id = stdout.match(/\(([^)]+)\)\s*$/m)[1];
    const doc = await client.getDocument(id, "json");
    assert.strictEqual(doc.title, title);
    assert.deepStrictEqual(doc.tags, ["#cli/frontmatter"]);

    const { markdown } = await client.getDocument(id, "markdown");
    assert(!markdown.includes("tags:"), "frontmatter should not end up in the document body");
  });
});
