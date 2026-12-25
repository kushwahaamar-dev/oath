#!/usr/bin/env node
import { realDeps } from "./context.js";
import { run } from "./run.js";

const argv = process.argv.slice(2);
const stop = new AbortController();
// Only the watching command wants to finish its round; Ctrl-C ends everything else at once.
if (argv[0] === "keep") process.once("SIGINT", () => stop.abort());

process.exitCode = await run(argv, { ...realDeps, signal: stop.signal });
