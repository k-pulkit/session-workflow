// Flags of the session-ui command, apart from cli.ts so a test can read them without starting the server.

export const HELP = `session-ui - local dashboard for session workflow files

Usage: session-ui [options]
       session-ui check --session <name> [--root <dir>] [--drift] [--json]   (see session-ui check --help)

  --root <dir>      Workspace that holds .claude/sessions (default: the current folder, else
                    the nearest parent with .claude/sessions, below $HOME)
  --port <n>        Port (default: dashboard.port in ~/.session-workflow/settings.json, else 8765)
  --host <addr>     Address to bind (default 127.0.0.1)
  --session <name>  Session the page opens by default
  --demo            Open two made-up sample sessions (written to a new temp folder)
  --no-open         Do not open the browser
  -h, --help        Show this help`;

/** Options of the dashboard command; prints help or an error and exits on a bad flag. `root` is "" when not given. */
export function parseArgs(argv: string[], defaultPort = 8765) {
  const out = { root: "", port: defaultPort, host: "127.0.0.1", session: "", open: true, demo: false };
  const val = (i: number, flag: string) => {
    const v = argv[i];
    if (v === undefined) {
      console.error(`${flag} needs a value\n\n${HELP}`);
      process.exit(2);
    }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      console.log(HELP);
      process.exit(0);
    } else if (a === "--root") out.root = val(++i, a);
    else if (a === "--port") out.port = Number(val(++i, a));
    else if (a === "--host") out.host = val(++i, a);
    else if (a === "--session") out.session = val(++i, a);
    else if (a === "--no-open") out.open = false;
    else if (a === "--demo") out.demo = true;
    else {
      console.error(`unknown option: ${a}\n\n${HELP}`);
      process.exit(2);
    }
  }
  if (!Number.isInteger(out.port) || out.port <= 0 || out.port > 65535) {
    console.error(`bad port: ${out.port}`);
    process.exit(2);
  }
  return out;
}
