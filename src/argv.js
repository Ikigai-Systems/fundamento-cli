// Fundamento ids are 10 URL-safe base64 characters, so about 1 in 64 starts with "-",
// and Commander would read `funcli spaces get -iF06MOrAc` as an unknown option.
// A long option such as --base-url is never touched. Such a token is swapped for a sentinel before parsing and restored afterwards.

const SENTINEL = "\u0001";
const LEADING_DASH_ID = /^-(?!-)[A-Za-z0-9_-]{9}$/;

export function protectIds(argv) {
  return argv.map((arg) => (LEADING_DASH_ID.test(arg) ? SENTINEL + arg.slice(1) : arg));
}

export function restoreId(value) {
  if (Array.isArray(value)) return value.map(restoreId);
  if (typeof value === "string" && value.startsWith(SENTINEL)) return "-" + value.slice(SENTINEL.length);
  return value;
}

// Put the dash back on positional arguments and option values just before an action runs.
export function restoreIds(...commands) {
  for (const command of commands) {
    command.processedArgs = restoreId(command.processedArgs);
    for (const [key, value] of Object.entries(command.opts())) {
      if (restoreId(value) !== value) command.setOptionValue(key, restoreId(value));
    }
  }
}
