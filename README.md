# Fundamento CLI

Command line client for [Fundamento Cloud](https://fundamento.cloud) - a modern documentation and knowledge management platform.

## Installation

### From GitHub (recommended, no authentication)

The repository is public, so npm can install the CLI straight from git without any
registry configuration or token:

```bash
# Install globally from master
npm install -g github:Ikigai-Systems/fundamento-cli

# Or run without installing
npx github:Ikigai-Systems/fundamento-cli spaces list

# Pin to a specific commit or branch
npm install -g github:Ikigai-Systems/fundamento-cli#165c0b0
```

Requires `git` and Node.js >= 24.11.1.

### From GitHub Packages (requires a token)

GitHub's npm registry (`npm.pkg.github.com`) requires authentication **even for
public packages** - an anonymous request returns `401 Unauthorized`. So installing
from GitHub Packages always needs a token with the `read:packages` scope.

If you use the [GitHub CLI](https://cli.github.com/), make sure your token carries
that scope (the default `gh auth login` scopes do not include it):

```bash
gh auth refresh -h github.com -s read:packages
```

**Option A - store the token in `~/.npmrc` (simplest):**

```bash
npm config set @ikigai-systems:registry https://npm.pkg.github.com
npm config set //npm.pkg.github.com/:_authToken "$(gh auth token)"

npm install -g @ikigai-systems/fundamento-cli
```

This writes the token to `~/.npmrc` in plain text; re-run the second command when
the token is rotated.

**Option B - keep the token out of `~/.npmrc`:**

npm expands `${VAR}` in `.npmrc` from the environment, so the file can stay
secret-free. Put this in `~/.npmrc`:

```
@ikigai-systems:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

and export the token in your shell profile (or via direnv, 1Password, etc.):

```bash
export GITHUB_TOKEN=$(gh auth token)   # or a classic PAT with read:packages
npm install -g @ikigai-systems/fundamento-cli
```

If `GITHUB_TOKEN` is unset, npm sends the unexpanded value and the registry answers
with a confusing `401 ... User cannot be authenticated with the token provided` -
check that the variable is exported before debugging anything else.

**Option C - one-off install without changing any config:**

```bash
env "npm_config_//npm.pkg.github.com/:_authToken=$(gh auth token)" \
  npm install -g --@ikigai-systems:registry=https://npm.pkg.github.com \
  @ikigai-systems/fundamento-cli
```

#### Versioning

Releases follow [semantic versioning](https://semver.org) and are cut from
`master` automatically. Merged pull requests accumulate into a
`chore(master): release X.Y.Z` pull request; merging that one publishes the
version to the `latest` dist-tag, tags the commit, and writes the release notes
into [CHANGELOG.md](CHANGELOG.md) and a GitHub Release.

So `npm install` gives you the newest release rather than the newest commit, and
`funcli --version` reports what you have.

### From Source

```bash
git clone https://github.com/Ikigai-Systems/fundamento-cli.git
cd fundamento-cli
npm install
npm link
```

## Configuration

### API Key

You need a Fundamento API key to use this CLI. Get one from your [Fundamento account settings](https://fundamento.cloud).

Set your API key using one of these methods:

1. **Environment variable** (recommended):
   ```bash
   export FUNDAMENTO_API_KEY=your_api_key_here
   ```

2. **`.env` file** (for development):
   ```bash
   echo "FUNDAMENTO_API_KEY=your_api_key_here" > .env
   ```

3. **Command line option**:
   ```bash
   funcli --token your_api_key_here spaces list
   ```

### Base URL

By default, the CLI connects to `https://fundamento.cloud`. For testing or self-hosted instances, set the base URL using one of these methods:

1. **Environment variable**:
   ```bash
   export FUNDAMENTO_BASE_URL=http://localhost:3000
   ```

2. **`.env` file** (for development):
   ```bash
   echo "FUNDAMENTO_BASE_URL=http://localhost:3000" >> .env
   ```

3. **Command line option**:
   ```bash
   funcli --base-url http://localhost:3000 spaces list
   ```

## Usage

```bash
funcli [options] [command]
```

### Global Options

- `-t, --token <token>` - API token (overrides FUNDAMENTO_API_KEY)
- `-u, --base-url <url>` - Base URL (default: https://fundamento.cloud)
- `-V, --version` - Output the version number
- `-h, --help` - Display help

## Commands

This CLI talks to the Fundamento REST API v2 (`/api/v2`) only. Point it at a server that serves it; for an older server, use an earlier release of the CLI.

### Spaces

#### List all spaces

```bash
funcli spaces list
```

**Example output:**
```
Available Spaces:

Acme Inc. (EsTSuqOvx-)
  └─ 15 documents
Fundamento (Ioku6z_xP_)
  └─ 42 documents
My Space (z2zK66AaEF)
  └─ 8 documents
```

#### Get space details

```bash
funcli spaces get <space-id>
```

Shows space information with hierarchical document structure.

**Options:**
- `-j, --json` - Output as JSON

**Example:**
```bash
# Human-readable format
funcli spaces get z2zK66AaEF

# JSON format
funcli spaces get z2zK66AaEF --json
```



#### Create a new space

```bash
funcli spaces create <name>
```

Creates a new space. **Note:** Requires manager permissions in your organization.

**Arguments:**
- `<name>` - Space name (must be unique within your organization)

**Options:**
- `-a, --access-mode <mode>` - Access mode: `public`, `restricted`, or `private` (default: `public`)

**Access Modes:**
- **public**: Visible to all organization members
- **restricted**: Visible to organization members but with limited access
- **private**: Only visible to space members and teams

**Examples:**

```bash
# Create a public space (default)
funcli spaces create "My New Space"

# Create a private space
funcli spaces create "Private Team Space" --access-mode private

# Create a restricted space
funcli spaces create "Restricted Space" -a restricted
```

**Note:** When a space is created, a home document is automatically created for it.

### Search

```bash
funcli search [query]
```

Finds documents and tables by title substring (at least 2 characters), tags, space and update time. Document content is not searched. Provide a query or at least one filter.

**Options:**
- `--type <type>` - Only `document` or `table` (can be repeated)
- `--tag <tag>` - Only objects with this tag; all given tags must match (can be repeated)
- `-s, --space <id>` - Only search in this space
- `--updated-after <date>` / `--updated-before <date>` - ISO 8601 date or time
- `-l, --limit <n>` - Results per page, up to 100 (default: 50)
- `--cursor <cursor>` - Continue after the page that printed this cursor
- `-j, --json` - Output as JSON, including a `mention` snippet per result that links to it from Markdown

**Examples:**
```bash
funcli search roadmap
funcli search roadmap --type document --tag "#status/wip"
funcli search --updated-after 2026-10-01 --space z2zK66AaEF --json
```

### Who am I, and who else is there

```bash
funcli whoami          # the user, organization, role and token scopes
funcli users [query]   # people of the organization, by part of a name or email
```

Both take `--json`.

### Documents

#### List documents in a space

```bash
funcli documents list <space-id>
```

**Options:**
- `-j, --json` - Output as JSON

**Example:**
```bash
funcli documents list z2zK66AaEF
```

**Example output:**
```
Documents:

Meeting Notes (abc123)
Project Roadmap (def456)
API Documentation (ghi789)
```

#### Get document content

```bash
funcli documents get <document-id>
```

Retrieves document content in Markdown format. Someone who can edit the document reads what the editor has right now; the `sync_version` of that content is printed on stderr, so the Markdown on stdout can still be piped as it is.

**Options:**
- `-f, --format <format>` - Output format: `markdown` (default) or `json`
- `--saved` - Read the latest saved version instead of the editor's current content
- `--block-ids` - End every block with its `^id` marker. Send the markers back in an update and the blocks keep their ids, and so their comments.
- `--frontmatter` - With the markdown format, prefix the output with a YAML frontmatter block holding the title, tags, icon and color. `create` and `update` read the block back, so the file round-trips.

**Example:**
```bash
# Markdown format (default)
funcli documents get abc123

# JSON format (with metadata)
funcli documents get abc123 --format json

# Markdown with title, tags, icon and color as frontmatter
funcli documents get abc123 --frontmatter
```

#### Create a new document

```bash
funcli documents create <space-id> [file]
```

Creates a new document from a markdown file, Word/OpenOffice file, or stdin. Supports frontmatter for metadata.

**Arguments:**
- `<space-id>` - Space ID where the document will be created
- `[file]` - Path to file (optional, reads markdown from stdin if omitted)
  - Markdown files: `.md`
  - Word/OpenOffice files: `.docx`, `.doc`, `.odt`, `.rtf`, `.txt`

**Options:**
- `-p, --parent <id>` - Parent document ID (for nested documents)
- `-t, --title <title>` - Document title (overrides frontmatter and filename)
- `-i, --icon <emoji>` - Document icon, a single emoji (e.g. `--icon 🗺️`)
- `--label-color <name>` - Color label: `crimson`, `orange`, `lime`, `teal`, `blue`, `indigo`, `magenta` or `slate`

**Frontmatter Support:**

You can include metadata in your markdown file using YAML frontmatter:

```markdown
---
title: My Document Title
parentId: abc123
tags:
  - project/alpha
  - status/draft
---

# Document content starts here
```

Tags listed in the frontmatter are added to the new document. The keys `fundamento/icon` and `fundamento/color` set the icon and the color label; a value that isn't a single emoji or one of the eight color names is ignored. `--icon` and `--label-color` take precedence.

**Title Resolution Priority:**
1. CLI option (`--title`)
2. Frontmatter (`title`)
3. Filename (without extension)
4. "Untitled" (fallback)

**Parent Resolution Priority:**
1. CLI option (`--parent`)
2. Frontmatter (`parentId`)
3. None (document created at space root)

**Examples:**

```bash
# Create from markdown file (title from frontmatter or filename)
funcli documents create z2zK66AaEF my-document.md

# Create from Word document
funcli documents create z2zK66AaEF report.docx

# Create from OpenOffice document
funcli documents create z2zK66AaEF document.odt

# Create from file with custom title
funcli documents create z2zK66AaEF my-document.md --title "Custom Title"

# Create nested document (under parent)
funcli documents create z2zK66AaEF child.md --parent abc123

# Create nested Word document
funcli documents create z2zK66AaEF section.docx --parent abc123 --title "Section 1"

# Create from stdin (markdown only)
echo "# My Document\n\nContent here" | funcli documents create z2zK66AaEF

# Create from stdin with title
cat document.md | funcli documents create z2zK66AaEF --title "New Document"
```

**Example with frontmatter:**

```bash
# my-document.md
---
title: API Documentation
parentId: def456
---

# API Reference

This document contains API documentation...
```

```bash
funcli documents create z2zK66AaEF my-document.md
# Creates "API Documentation" as child of def456
```

#### Update a document

```bash
funcli documents update <document-id> [file]
```

Renames a document, changes its icon or color label, or replaces its content with markdown from a file or stdin. Replacing the content creates a new version of the document while preserving its history; a rename, icon change or color change on its own does not.

**Arguments:**
- `<document-id>` - ID of the document to update
- `[file]` - Path to markdown file, or `-` for stdin. When omitted, stdin is read unless `--title`, `--icon`/`--no-icon` or `--label-color`/`--no-label-color` is given.

**Options:**
- `-t, --title <title>` - New title
- `-i, --icon <emoji>` - New icon, a single emoji
- `--no-icon` - Remove the icon
- `--label-color <name>` - New color label (see the names under `create`)
- `--no-label-color` - Remove the color label
- `--sync-version <n>` - The `sync_version` that `documents get` printed. Replacing the content needs it, and is refused (409, naming the current one) if the document changed since.
- `--force` - Replace the content without a `--sync-version`, over whatever is there now

The option is `--label-color` rather than `--color` because the terminal color libraries treat `--color` and `--no-color` as switches for the CLI's own output.

Icons are separate from titles: a title is stored exactly as given, so `--title "🔥 Roadmap"` keeps the emoji in the title. Use `--icon` to set the icon.

**Frontmatter Support:**

The update command supports YAML frontmatter for tags, just like the create command:

```markdown
---
tags:
  - updated/tag1
  - updated/tag2
---

# Updated content starts here
```

**Note:** Tags from frontmatter will replace any existing tags on the document.

**Examples:**

```bash
# Update from file
funcli documents update abc123 updated-content.md

# Update from stdin
echo "# Updated Content\n\nNew text here" | funcli documents update abc123

# Update from stdin (multiline)
cat updated-document.md | funcli documents update abc123

# Update with tags from frontmatter
funcli documents update abc123 document-with-tags.md

# Rename a document (content is left alone)
funcli documents update abc123 --title "Project Roadmap"

# Set or remove the icon
funcli documents update abc123 --icon 🗺️
funcli documents update abc123 --no-icon

# Set or remove the color label
funcli documents update abc123 --label-color teal
funcli documents update abc123 --no-label-color

# Rename and replace content from stdin in one go
cat roadmap.md | funcli documents update abc123 - --title "Project Roadmap"
```

**Example with frontmatter:**

```bash
# updated-content.md
---
tags:
  - version/2.0
  - status/reviewed
---

# Updated API Documentation

This document has been updated with new information...
```

```bash
funcli documents update abc123 updated-content.md
# Updates document abc123 and replaces tags with "version/2.0" and "status/reviewed"
```

**Notes:**
- Creates a new version of the document (preserves history)
- Updates the document's sync state for real-time collaboration
- Tags from frontmatter replace existing tags
- Does not change the document's hierarchy position

### Attachments

```bash
funcli attachments get <id>                 # name, type, size, where it is, and the Markdown that embeds it
funcli attachments get <id> --output out.pdf  # download it
funcli attachments upload <document-id> <file>  # upload, and print the Markdown that embeds it
```

Paste the printed `![name](attachment:<id>)` line into the document's Markdown to show the file there.

### Tables

```bash
funcli tables list [--space <id>] [--name <name>]
funcli tables get <table-id>      # columns
funcli tables rows <table-id>     # rows as JSON, formulas evaluated (--raw for stored values)
```

#### Rename a table or change its icon or color

```bash
funcli tables update <table-id> [options]
```

**Options:**
- `-n, --name <name>` - New name (must be unique within the table's space)
- `-i, --icon <emoji>` - New icon, a single emoji
- `--no-icon` - Remove the icon
- `--label-color <name>` - New color label: `crimson`, `orange`, `lime`, `teal`, `blue`, `indigo`, `magenta` or `slate`
- `--no-label-color` - Remove the color label

At least one option is required.

**Examples:**

```bash
funcli tables update xyz789 --name "Q3 Metrics"
funcli tables update xyz789 --icon 📊
funcli tables update xyz789 --name "Q3 Metrics" --no-icon
funcli tables update xyz789 --label-color indigo
```

### Import

Imports a whole directory - markdown, Word/OpenOffice files, images, PDFs and any other
attachments - into a space. Files are uploaded first and then processed on the server, so
large directories can be resumed if the upload is interrupted.

#### Start an import

```bash
funcli import start <space-id> <directory>
```

**Options:**
- `-f, --format <format>` - Source format: `generic` or `obsidian` (auto-detected: a directory containing `.obsidian/` is treated as an Obsidian vault)
- `-c, --concurrency <n>` - Number of parallel uploads (default: 5)
- `--ignore <pattern>` - Glob pattern of names to skip (repeatable). Hidden files and folders (starting with `.`) are always skipped
- `--session-file <path>` - Where to keep the resume file (default: `<directory>/.fundamento-session.json`)

**Behavior:**
- Each folder becomes a document, and the files inside it become its children
- Siblings are ordered folders first, then alphabetically - the same as the source directory
- `.md`/`.markdown`, `.docx` and `.odt` files become documents; frontmatter `title` and `tags` are applied
- Every other file is stored as an attachment
- `[[wiki links]]`, embeds and links to local images and files are turned into links to the imported documents and attachments
- Documents are created at the space root; importing under an existing document is not supported

**Example:**

```bash
funcli import start z2zK66AaEF ./my-notes
```

Running `import start` again on the same directory resumes the previous session rather than
creating a second copy. To import the directory afresh, reset it first:

```bash
funcli import reset ./my-notes
```

#### Manage an import

Each command takes either the session ID or the imported directory:

```bash
funcli import status ./my-notes            # progress summary
funcli import log ./my-notes --failed-only # file-by-file results (add --json for JSON)
funcli import retry ./my-notes             # retry failed files
funcli import cancel ./my-notes            # cancel and remove the session file
```

## Examples

### Export a document to a file

```bash
funcli documents get abc123 > document.md

# Keep the title, tags, icon and color too
funcli documents get abc123 --frontmatter > document.md
```

### Create and import documents

```bash
# Create a simple document
echo "# My Notes\n\nSome content" | funcli documents create z2zK66AaEF --title "Daily Notes"

# Import an existing markdown file
funcli documents create z2zK66AaEF README.md

# Import a Word document
funcli documents create z2zK66AaEF report.docx

# Import an OpenOffice document
funcli documents create z2zK66AaEF document.odt --title "Important Document"

# Update an existing document
funcli documents update abc123 updated-content.md

# Update from stdin
cat changes.md | funcli documents update abc123

# Create a nested document hierarchy
funcli documents create z2zK66AaEF parent.md
# Note the ID of the created document, then:
funcli documents create z2zK66AaEF child.md --parent <parent-id>

# Batch import markdown documents
for file in docs/*.md; do
  funcli documents create z2zK66AaEF "$file"
done

# Batch import Word documents
for file in reports/*.docx; do
  funcli documents create z2zK66AaEF "$file"
done
```

### Search for a space and get its documents

```bash
# List all spaces and find the one you want
funcli spaces list

# Get documents from that space
funcli documents list EsTSuqOvx-

# Read a specific document
funcli documents get def456
```

### Use with jq for JSON processing

```bash
# Get all document titles from a space
funcli documents list z2zK66AaEF --json | jq -r '.[].title'

# Get document with metadata
funcli documents get abc123 --format json | jq '.title, .created_at'
```

### Pipe to other tools

```bash
# Convert document to PDF using pandoc
funcli documents get abc123 | pandoc -f markdown -o document.pdf

# Search within document content
funcli documents get abc123 | grep "TODO"
```

## Development

### Prerequisites

- Node.js >= 24.11.1

### Setup

```bash
git clone https://github.com/Ikigai-Systems/fundamento-cli.git
cd fundamento-cli
npm install
```

### Running locally

```bash
node bin/funcli.js --help
```

### Running tests

```bash
npm test
```

### Linting

```bash
npm run lint
```

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## Support

For issues and feature requests, please use the [GitHub issue tracker](https://github.com/Ikigai-Systems/fundamento-cli/issues).

## Related Projects

- [Fundamento Cloud](https://fundamento.cloud) - The main web application
- [Fundamento Documentation](https://fundamento.cloud) - Official documentation
