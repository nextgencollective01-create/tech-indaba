import { runPipeline } from "./pipeline.js";

const dryRun = process.argv.includes("--dry-run");
await runPipeline({ dryRun });
