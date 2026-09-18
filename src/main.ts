import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { loadConfig } from "./config";
import { startServer } from "./server";

export async function main(args = Bun.argv.slice(2)) {
  const { values } = parseArgs({ args, options: { config: { type: "string" }, socket: { type: "string" }, help: { type: "boolean", short: "h" } }, allowPositionals: false });
  if (values.help) {
    console.log("Flyflor — a local agent service\n\nUsage: flyflor [--config ./.flyflor/config.jsonc] [--socket PATH]\n\nConnect with: bun run client.ts [--socket PATH]");
    return;
  }
  const config = await loadConfig(resolve(values.config ?? ".flyflor/config.jsonc"));
  const server = await startServer(config, { socket: values.socket });
  console.log(`Flyflor listening on ${server.endpoint}`);
  console.log(`${server.models.length} model(s) available.`);
  for (const warning of server.warnings) console.error(warning);
  let closing = false;
  const stop = async () => {
    if (closing) return;
    closing = true;
    await server.stop();
    process.off("SIGINT", stop); process.off("SIGTERM", stop);
  };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}

if (import.meta.main) main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
