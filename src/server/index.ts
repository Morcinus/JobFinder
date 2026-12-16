import { resolve } from "node:path";
import { makeApp } from "./app";
import { Codex } from "./codex";
import { JobsCz } from "./jobs-cz";
import { Store } from "./store";
import { Workflow } from "./workflow";

const store = await Store.open(resolve(process.env.JOBFINDER_REPO ?? "."));
const workflow = new Workflow(store, new JobsCz(), new Codex());
const app = await makeApp(workflow);
const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: process.env.HOST ?? "127.0.0.1" });
console.info(`JobFinder is listening at http://localhost:${port}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  });
}
