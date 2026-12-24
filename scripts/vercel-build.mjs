// Vercel runs the `vercel-build` script instead of `build`. Production deploys apply database
// migrations first, so the schema always matches the code being deployed. Previews only build.
import { execSync } from "node:child_process";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });

if (process.env.VERCEL_ENV === "production") {
  if (process.env.DATABASE_URL) run("npm run db:migrate");
  else console.warn("[vercel-build] DATABASE_URL is not set, so migrations were skipped.");
}
run("npm run build");
