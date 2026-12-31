import { Command } from "commander";
import chalk from "chalk";
import { Config } from "./config.js";
import { protectIds, restoreIds } from "./argv.js";
import { FundamentoClient } from "./client.js";
import { ImportSessionManager } from "./import_session.js";
import { prepareMarkdownDocument } from "./markdown_document.js";
import fs from "fs";
import path from "path";

const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const program = new Command();

// Helper function to wrap action handlers with client initialization and error handling
function withClient(handler) {
  return async (...args) => {
    try {
      const config = new Config({
        apiKey: program.opts().token,
        baseUrl: program.opts().baseUrl
      });
      const client = new FundamentoClient(config);
      await handler(client, ...args);
    } catch (error) {
      console.error(chalk.red("Error:"), error.message);
      process.exit(1);
    }
  };
}

program
  .name("funcli")
  .description("CLI client for Fundamento Cloud")
  .version(pkg.version)
  .option("-t, --token <token>", "API token (overrides FUNDAMENTO_API_KEY)")
  .option("-u, --base-url <url>", "Base URL (default: https://fundamento.cloud)");

const spacesCommand = program
  .command("spaces")
  .description("Manage spaces");

spacesCommand
  .command("list")
  .description("List all available spaces")
  .option("--archived", "List the archived spaces instead")
  .action(withClient(async (client, options) => {
    const spaces = await client.listSpaces({ archived: options.archived });

    console.log(chalk.bold("\nAvailable Spaces:\n"));

    for (const space of spaces) {
      console.log(chalk.cyan(`${space.name}`) + chalk.gray(` (${space.id})`));
    }

    console.log();
  }));

spacesCommand
  .command("get <id>")
  .description("Get details of a specific space")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, id, options) => {
    const space = await client.getSpace(id);

    if (options.json) {
      console.log(JSON.stringify(space, null, 2));
    } else {
      console.log(chalk.bold(`\n${space.name}`) + chalk.gray(` (${space.id})`));
      console.log();

      if (space.documents && space.documents.length > 0) {
        console.log(chalk.bold("Documents:"));
        printDocumentTree(space.documents, 0);
      } else {
        console.log(chalk.gray("No documents"));
      }

      console.log();
    }
  }));

spacesCommand
  .command("create <name>")
  .description("Create a new space")
  .option("-a, --access-mode <mode>", "Access mode: public, restricted, or private (default: public)", "public")
  .action(withClient(async (client, name, options) => {
    // Validate access mode
    const validModes = ["public", "restricted", "private"];
    const accessMode = options.accessMode.toLowerCase();
    if (!validModes.includes(accessMode)) {
      console.error(chalk.red("Error:"), `Invalid access mode. Must be one of: ${validModes.join(", ")}`);
      process.exit(1);
    }

    const space = await client.createSpace({ name, accessMode });

    console.log(chalk.green("✓") + " Space created successfully!");
    console.log(chalk.bold(space.name) + chalk.gray(` (${space.id})`));
    console.log(chalk.gray(`Access mode: ${space.access_mode}`));
  }));

spacesCommand
  .command("archive <id>")
  .description("Archive a space (manager role required)")
  .action(withClient(async (client, id) => {
    const space = await client.archiveSpace(id);
    console.log(chalk.green("✓") + " Space archived successfully!");
    console.log(chalk.bold(space.name) + chalk.gray(` (${space.id})`));
  }));

spacesCommand
  .command("unarchive <id>")
  .description("Unarchive a space (manager role required)")
  .action(withClient(async (client, id) => {
    const space = await client.unarchiveSpace(id);
    console.log(chalk.green("✓") + " Space unarchived successfully!");
    console.log(chalk.bold(space.name) + chalk.gray(` (${space.id})`));
  }));

program
  .command("whoami")
  .description("Show who the token acts as, in which organization, and what it may do")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, options) => {
    const me = await client.whoami();

    if (options.json) {
      console.log(JSON.stringify(me, null, 2));
      return;
    }

    console.log(chalk.bold(`${me.user.first_name || ""} ${me.user.last_name || ""}`.trim() || me.user.email) + chalk.gray(` <${me.user.email}>`));
    console.log(chalk.gray(`${me.organization.name}, ${me.role || "no role"}; token scopes: ${me.scopes.join(", ")}`));
  }));

program
  .command("users [query]")
  .description("Look up the people of the organization by part of a name or email")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, query, options) => {
    const users = await client.listUsers({ query });

    if (options.json) {
      console.log(JSON.stringify(users, null, 2));
      return;
    }

    for (const user of users) {
      console.log(chalk.cyan(`${user.first_name || ""} ${user.last_name || ""}`.trim() || user.email) + chalk.gray(` <${user.email}> (${user.id})`));
    }
  }));

program
  .command("search [query]")
  .description("Search documents and tables by title, tags, space and update time")
  .option("--type <type>", "Only documents or tables (document|table, can be repeated)", collect, [])
  .option("--tag <tag>", "Only objects with this tag; all given tags must match (can be repeated)", collect, [])
  .option("-s, --space <id>", "Only search in this space")
  .option("--updated-after <date>", "Only objects updated at or after this ISO 8601 date or time")
  .option("--updated-before <date>", "Only objects updated at or before this ISO 8601 date or time")
  .option("-l, --limit <n>", "Results per page, up to 100 (default: 50)", parseInt)
  .option("--cursor <cursor>", "Continue after the page that printed this cursor")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, query, options) => {
    const types = options.type.map(searchObjectType);

    const result = await client.search({
      query,
      types,
      tags: options.tag,
      spaceId: options.space,
      updatedAfter: options.updatedAfter,
      updatedBefore: options.updatedBefore,
      limit: options.limit,
      cursor: options.cursor
    });

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printSearchResults(result);
    }
  }));

const documentsCommand = program
  .command("documents")
  .description("Manage documents");

documentsCommand
  .command("list <space-id>")
  .description("List documents in a space")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, spaceId, options) => {
    const documents = await client.listDocuments(spaceId);

    if (options.json) {
      console.log(JSON.stringify(documents, null, 2));
    } else {
      console.log(chalk.bold("\nDocuments:\n"));

      for (const doc of documents) {
        console.log(chalk.cyan(withIcon(doc, doc.title)) + chalk.gray(` (${doc.id})`) + withColor(doc));
      }

      console.log();
    }
  }));

documentsCommand
  .command("get <id>")
  .description("Get a document")
  .option("-f, --format <format>", "Output format (markdown|json)", "markdown")
  .option("--frontmatter", "Prefix the markdown with a YAML frontmatter block (title, tags, icon, color); markdown format only")
  .option("--block-ids", "End every block with its ^id marker, so edits keep the blocks' comments; markdown format only")
  .option("--saved", "Read the latest saved version instead of what the editor has now")
  .action(withClient(async (client, id, options) => {
    const read = { frontmatter: options.frontmatter, blockIds: options.blockIds, source: options.saved ? "saved_version" : undefined };

    if (options.format === "json") {
      console.log(JSON.stringify(await client.getDocument(id, "json", read), null, 2));
      return;
    }

    const { markdown, syncVersion } = await client.getDocument(id, "markdown", read);
    console.log(markdown);

    // On stderr, so the Markdown on stdout can be piped as it is.
    if (syncVersion !== null) {
      console.error(chalk.gray(`sync_version: ${syncVersion} (send it with --sync-version to replace the content)`));
    }
  }));

documentsCommand
  .command("create <space-id>")
  .description("Create a new document from markdown file, Word/OpenOffice file, or stdin")
  .argument("[file]", "File to upload (markdown, .docx, .doc, .odt, etc.) or omit to read markdown from stdin")
  .option("-p, --parent <id>", "Parent document ID (for nested documents)")
  .option("-t, --title <title>", "Document title (overrides frontmatter)")
  .option("-i, --icon <emoji>", "Document icon, a single emoji")
  .option("--label-color <name>", "Color label: crimson, orange, lime, teal, blue, indigo, magenta or slate")
  .action(withClient(async (client, spaceId, file, options) => {
    // Determine if this is a file upload (Word/OpenOffice) or markdown content
    const fileUploadExtensions = [".docx", ".doc", ".odt", ".rtf", ".txt"];
    const isFileUpload = file && fileUploadExtensions.some(ext => file.toLowerCase().endsWith(ext));

    if (isFileUpload) {
      // File upload path - send file directly
      if (!fs.existsSync(file)) {
        console.error(chalk.red("Error:"), `File not found: ${file}`);
        process.exit(1);
      }

      // Determine title (priority: CLI arg > filename)
      let title = options.title;
      if (!title) {
        title = path.basename(file, path.extname(file));
      }

      // Create document from file
      const document = await client.createDocument(spaceId, {
        title,
        icon: options.icon,
        color: options.labelColor,
        parentDocumentId: options.parent,
        file
      });

      console.log(chalk.green("✓") + " Document created successfully from file!");
      console.log(chalk.bold(withIcon(document, document.title)) + chalk.gray(` (${document.id})`) + withColor(document));
    } else {
      // Markdown path - frontmatter supplies title, parent, tags, icon and color
      let content;
      if (file) {
        content = fs.readFileSync(file, "utf8");
      } else {
        // Read from stdin
        content = await readStdin();
      }

      const document = await client.createDocument(spaceId, {
        ...prepareMarkdownDocument(content, {
          title: options.title,
          parent: options.parent,
          file
        }),
        icon: options.icon,
        color: options.labelColor
      });

      console.log(chalk.green("✓") + " Document created successfully!");
      console.log(chalk.bold(withIcon(document, document.title)) + chalk.gray(` (${document.id})`) + withColor(document));
    }
  }));

documentsCommand
  .command("update <id>")
  .description("Rename a document, change its icon or color, or replace its content from a markdown file or stdin")
  .argument("[file]", "Markdown file, or - for stdin (stdin is read by default when no --title, --icon or --label-color is given)")
  .option("-t, --title <title>", "New document title")
  .option("-i, --icon <emoji>", "New document icon, a single emoji")
  .option("--no-icon", "Remove the document's icon")
  .option("--label-color <name>", "New color label: crimson, orange, lime, teal, blue, indigo, magenta or slate")
  .option("--no-label-color", "Remove the document's color label")
  .option("--sync-version <n>", "The sync_version `documents get` printed, which replacing the content must send; refused if the document changed since", parseInt)
  .option("--force", "Replace the content over whatever is there now, without a --sync-version")
  .action(withClient(async (client, id, file, options) => {
    const title = options.title;
    const icon = iconOption(options);
    const color = colorOption(options);

    // Content comes from the file or stdin. A bare rename or icon change must not sit
    // waiting on stdin, so stdin is then only read when asked for with "-".
    let content;
    if (file && file !== "-") {
      content = fs.readFileSync(file, "utf8");
    } else if (file === "-" || (title === undefined && icon === undefined && color === undefined)) {
      content = await readStdin();
    }

    // Replacing the content over edits the caller has not seen loses them, so it needs the
    // version it was read at, or an explicit --force.
    let syncVersion = options.syncVersion;
    if (content !== undefined && syncVersion === undefined) {
      if (!options.force) {
        console.error(chalk.red("Error:"), "Replacing the content needs --sync-version <n> (from `funcli documents get`), or --force to replace whatever is there now");
        process.exit(1);
      }
      syncVersion = (await client.getDocument(id, "json", { source: "live" })).sync_version;
    }

    const document = await client.updateDocument(id, {
      title,
      icon,
      color,
      markdown: content,
      syncVersion
    });

    console.log(chalk.green("✓") + " Document updated successfully!");
    console.log(chalk.bold(withIcon(document, document.title)) + chalk.gray(` (${document.id})`) + withColor(document));
    if (document.sync_version !== undefined) {
      console.log(chalk.gray(`sync_version: ${document.sync_version}`));
    }
  }));

const attachmentsCommand = program
  .command("attachments")
  .description("Look at, download and upload attachments");

attachmentsCommand
  .command("get <id>")
  .description("Show an attachment, or download it with --output")
  .option("-o, --output <path>", "Download the file to this path")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, id, options) => {
    const attachment = await client.getAttachment(id);

    if (options.output) {
      await client.downloadAttachment(id, options.output);
      console.log(chalk.green("✓") + ` Saved ${attachment.name} to ${options.output}`);
    } else if (options.json) {
      console.log(JSON.stringify(attachment, null, 2));
    } else {
      console.log(chalk.bold(attachment.name) + chalk.gray(` (${attachment.id})`));
      console.log(chalk.gray(`${attachment.mime_type || "unknown type"}, ${attachment.size ?? "unknown"} bytes, in ${attachment.parent.type} ${attachment.parent.id}`));
      console.log(chalk.gray(`Markdown: ${attachment.embed}`));
    }
  }));

attachmentsCommand
  .command("upload <document-id> <file>")
  .description("Upload a file to a document, and print the Markdown that shows it there")
  .action(withClient(async (client, documentId, file) => {
    if (!fs.existsSync(file)) {
      console.error(chalk.red("Error:"), `File not found: ${file}`);
      process.exit(1);
    }

    const attachment = await client.uploadAttachment(documentId, file);

    console.log(chalk.green("✓") + " Attachment uploaded!");
    console.log(chalk.bold(attachment.name) + chalk.gray(` (${attachment.id})`));
    console.log(attachment.embed);
  }));

const tablesCommand = program
  .command("tables")
  .description("Manage tables");

tablesCommand
  .command("list")
  .description("List tables")
  .option("-s, --space <id>", "Only tables in this space")
  .option("-n, --name <name>", "Only tables with exactly this name")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, options) => {
    const tables = await client.listTables({ spaceId: options.space, name: options.name });

    if (options.json) {
      console.log(JSON.stringify(tables, null, 2));
      return;
    }

    for (const table of tables) {
      console.log(chalk.cyan(withIcon(table, table.name)) + chalk.gray(` (${table.id})`) + withColor(table));
    }
  }));

tablesCommand
  .command("get <id>")
  .description("Show a table's columns")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, id, options) => {
    const table = await client.getTable(id);

    if (options.json) {
      console.log(JSON.stringify(table, null, 2));
      return;
    }

    console.log(chalk.bold(withIcon(table, table.name)) + chalk.gray(` (${table.id})`) + withColor(table));
    for (const column of table.columns) {
      console.log(`  ${column.name}` + chalk.gray(` (${column.id}, ${column.kind})`));
    }
  }));

tablesCommand
  .command("rows <id>")
  .description("Print a table's rows as JSON, keyed by column id")
  .option("--raw", "Stored values instead of evaluated formulas")
  .action(withClient(async (client, id, options) => {
    console.log(JSON.stringify(await client.listTableRows(id, { evaluate: !options.raw }), null, 2));
  }));

tablesCommand
  .command("update <id>")
  .description("Rename a table or change its icon or color")
  .option("-n, --name <name>", "New table name (must be unique within the space)")
  .option("-i, --icon <emoji>", "New table icon, a single emoji")
  .option("--no-icon", "Remove the table's icon")
  .option("--label-color <name>", "New color label: crimson, orange, lime, teal, blue, indigo, magenta or slate")
  .option("--no-label-color", "Remove the table's color label")
  .action(withClient(async (client, id, options) => {
    const name = options.name;
    const icon = iconOption(options);
    const color = colorOption(options);

    if (name === undefined && icon === undefined && color === undefined) {
      console.error(chalk.red("Error:"), "Provide --name, --icon, --no-icon, --label-color or --no-label-color");
      process.exit(1);
    }

    const table = await client.updateTable(id, { name, icon, color });

    console.log(chalk.green("✓") + " Table updated successfully!");
    console.log(chalk.bold(withIcon(table, table.name)) + chalk.gray(` (${table.id})`) + withColor(table));
  }));

const formulasCommand = program
  .command("formulas")
  .description("Evaluate formulas");

formulasCommand
  .command("eval")
  .description("Evaluate a formula expression (pass as argument or pipe via stdin)")
  .argument("[formula]", "Formula to evaluate (omit to read from stdin)")
  .option("-s, --space <id>", "Space ID (required for table references)")
  .option("-j, --json", "Output raw JSON response")
  .action(withClient(async (client, formula, options) => {
    if (!formula) {
      formula = await readStdin();
      formula = formula.trim();
    }
    if (!formula) {
      console.error(chalk.red("Error:"), "No formula provided");
      process.exit(1);
    }

    const result = await client.evalFormula(formula, options.space);
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(result.result);
      if (result.commands?.length > 0) {
        console.log(chalk.gray(`\n${result.commands.length} command(s) executed`));
      }
    }
  }));

const importCommand = program
  .command("import")
  .description("Batch import documents and attachments using session-based pipeline");

importCommand
  .command("start <space-id> <directory>")
  .description("Start a new batch import session from a local directory")
  .option("-f, --format <format>", "Source format: generic or obsidian (auto-detected if not set)")
  .option("-c, --concurrency <n>", "Upload concurrency (default: 5)", parseInt)
  .option("--ignore <pattern>", "Glob pattern to ignore (can be repeated)", collect, [])
  .option("--session-file <path>", "Path to session resume file (default: <directory>/.fundamento-session.json)")
  .action(withClient(async (client, spaceId, directory, options) => {
    if (!fs.existsSync(directory)) {
      console.error(chalk.red("Error:"), `Directory not found: ${directory}`);
      process.exit(1);
    }
    if (!fs.statSync(directory).isDirectory()) {
      console.error(chalk.red("Error:"), `Path is not a directory: ${directory}`);
      process.exit(1);
    }

    const manager = new ImportSessionManager(client, {
      concurrency: options.concurrency,
      ignore: options.ignore
    });

    await manager.start(spaceId, directory, {
      format: options.format,
      sessionFile: options.sessionFile
    });
  }));

const SESSION_FILE_NAME = ".fundamento-session.json";

function resolveSessionId(sessionIdOrDir) {
  const sessionFile = path.join(sessionIdOrDir, SESSION_FILE_NAME);
  if (!fs.existsSync(sessionFile)) return sessionIdOrDir;
  try {
    const data = JSON.parse(fs.readFileSync(sessionFile, "utf8"));
    if (!data.session_id) throw new Error();
    return data.session_id;
  } catch {
    console.error(chalk.red("Error:"), `Invalid session file: ${sessionFile}`);
    process.exit(1);
  }
}

importCommand
  .command("status <session-id|directory>")
  .description("Show current status of an import session")
  .action(withClient(async (client, sessionIdOrDir) => {
    const manager = new ImportSessionManager(client);
    await manager.status(resolveSessionId(sessionIdOrDir));
  }));

importCommand
  .command("cancel <session-id|directory>")
  .description("Cancel a pending or uploading import session")
  .action(withClient(async (client, sessionIdOrDir) => {
    const manager = new ImportSessionManager(client);
    const sessionId = resolveSessionId(sessionIdOrDir);
    try {
      await manager.cancel(sessionId);
    } catch (error) {
      if (error.message.includes("404")) {
        console.log(`Session ${sessionId} no longer exists on the server.`);
      } else {
        throw error;
      }
    }
    const sessionFile = path.join(sessionIdOrDir, SESSION_FILE_NAME);
    if (fs.existsSync(sessionFile)) {
      fs.unlinkSync(sessionFile);
      console.log(`Removed session file: ${sessionFile}`);
    }
  }));

importCommand
  .command("retry <session-id|directory>")
  .description("Retry failed files in an import session")
  .action(withClient(async (client, sessionIdOrDir) => {
    const manager = new ImportSessionManager(client);
    await manager.retry(resolveSessionId(sessionIdOrDir));
  }));

importCommand
  .command("log <session-id|directory>")
  .description("Show file-by-file import log for a session")
  .option("--failed-only", "Only show failed files")
  .option("-j, --json", "Output as JSON")
  .action(withClient(async (client, sessionIdOrDir, options) => {
    const manager = new ImportSessionManager(client);
    await manager.log(resolveSessionId(sessionIdOrDir), { failedOnly: options.failedOnly, json: options.json });
  }));

importCommand
  .command("reset <directory>")
  .description("Remove the local session file so the directory can be imported fresh")
  .action(async (directory) => {
    try {
      const sessionFile = path.join(directory, SESSION_FILE_NAME);
      if (!fs.existsSync(sessionFile)) {
        console.log("No session file found — nothing to reset.");
        return;
      }
      fs.unlinkSync(sessionFile);
      console.log(chalk.green("✓") + ` Removed ${sessionFile}`);
      console.log(chalk.gray(`Run \`funcli import start <space-id> ${directory}\` to start a fresh import.`));
    } catch (error) {
      console.error(chalk.red("Error:"), error.message);
      process.exit(1);
    }
  });

// Commander turns --icon <emoji> into a string and --no-icon into false, and leaves
// the option out when neither is given. The API takes "" to remove an icon.
function iconOption(options) {
  if (options.icon === false) return "";
  return options.icon;
}

// Same shape for the color label. The option is --label-color rather than --color because
// chalk reads --color and --no-color from the command line to force or disable terminal
// colors, which would change the output instead of the document.
function colorOption(options) {
  if (options.labelColor === false) return "";
  return options.labelColor;
}

// The color is a name; show it after the id rather than painting the title, since terminals
// have no underline color to match the app.
function withColor(item) {
  return item.color ? chalk.gray(` · ${item.color}`) : "";
}

// The API returns the icon separately from the title, as { type, value }.
function withIcon(item, label) {
  return item.icon?.value ? `${item.icon.value} ${label}` : label;
}

function collect(value, previous) {
  return previous.concat([value]);
}

function searchObjectType(type) {
  const objectType = { document: "Document", table: "Table" }[type.toLowerCase()];

  if (!objectType) {
    throw new Error(`Unknown --type "${type}": use document or table`);
  }

  return objectType;
}

function printSearchResults({ data, next_cursor: nextCursor, total }) {
  if (data.length === 0) {
    console.log(chalk.gray("\nNothing found.\n"));
    return;
  }

  console.log();

  for (const object of data) {
    const tags = object.tags.length ? chalk.gray(` ${object.tags.join(" ")}`) : "";

    console.log(
      chalk.cyan(object.title)
      + chalk.gray(` (${object.object_type.toLowerCase()} ${object.id})`)
      + tags
    );
  }

  const more = nextCursor ? `, more with --cursor ${nextCursor}` : "";

  const count = typeof total === "number" && total > data.length ? `${data.length} of ${total}` : `${data.length}`;

  console.log(chalk.gray(`\n${count} result(s)${more}\n`));
}

function printDocumentTree(documents, level) {
  const indent = "  ".repeat(level);

  for (const doc of documents) {
    console.log(indent + chalk.cyan(withIcon(doc, doc.title)) + chalk.gray(` (${doc.id})`) + withColor(doc));

    if (doc.children && doc.children.length > 0) {
      printDocumentTree(doc.children, level + 1);
    }
  }
}

async function readStdin() {
  const chunks = [];

  return new Promise((resolve, reject) => {
    process.stdin.setEncoding("utf8");

    process.stdin.on("data", (chunk) => {
      chunks.push(chunk);
    });

    process.stdin.on("end", () => {
      resolve(chunks.join(""));
    });

    process.stdin.on("error", (error) => {
      reject(error);
    });
  });
}

program.hook("preAction", (thisCommand, actionCommand) => restoreIds(thisCommand, actionCommand));

program.parse(protectIds(process.argv));
