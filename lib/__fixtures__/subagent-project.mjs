import { ProjectTrustStore } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";

const { patchProjectOverrides } = await createJiti(import.meta.url).import("../miro-project-overrides.ts");

// These fixtures use a private temporary directory as both agentDir and cwd.
// Project-local profiles use their own enabled flag; inherited roles need opt-in.
export function trustFixtureProject(dir, inheritedProfiles = [], cwd = dir) {
  new ProjectTrustStore(dir).set(cwd, true);
  for (const name of inheritedProfiles) patchProjectOverrides(cwd, "agents", name, true);
}

export { patchProjectOverrides };
