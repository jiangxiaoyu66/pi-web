#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
root=$PWD
box=$(mktemp -d); box=$(cd "$box" && pwd -P); mkdir "$box/app" "$box/home"
port=$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
trap 'cp "$box/dev.log" /tmp/pi-capabilities-isolated-dev.log 2>/dev/null || true; if test -n "${pid:-}"; then kill -- -$pid 2>/dev/null || true; wait $pid 2>/dev/null || true; sleep 2; fi; rm -rf "$box" || { sleep 2; rm -rf "$box"; }' EXIT
rsync -a --exclude=node_modules --exclude=.next --exclude=.git --exclude='.env*' --exclude=test-results ./ "$box/app/"
cp -cR node_modules "$box/app/" # macOS APFS clone, no shared writable dependency tree
for x in a b; do
 p="$box/$x/demo"; mkdir -p "$p/.pi" "$box/agent/sessions/$x"; printf '{"type":"session","version":3,"id":"fixture-%s","timestamp":"2026-01-01T00:00:00Z","cwd":"%s"}\n{"type":"message","id":"test","parentId":null,"timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"fixture"}}\n' "$x" "$p" > "$box/agent/sessions/$x/2026-01-01T00-00-00-000Z_fixture-$x.jsonl"
done
p="$box/a/demo"; mkdir -p "$p/.pi/skills/sample" "$p/.pi/agents"
printf '%s\n' --- 'name: sample' 'description: fixture' --- sample > "$p/.pi/skills/sample/SKILL.md"
printf '%s\n' --- 'name: helper' 'description: fixture' --- ABCD > "$p/.pi/agents/helper.md"
printf '{"%s":true}' "$p" > "$box/agent/trust.json"
if [[ ${1:-} == --definition-ui ]]; then
  long=global-ui-fixture-long-name-for-testing-readable-wrapped-skill
  mkdir -p "$box/agent/skills/$long"
  printf '%s\n' --- "name: $long" 'description: fixture' --- fixture > "$box/agent/skills/$long/SKILL.md"
  printf '{"mcpServers":{"local-server":{"command":"false","enabled":true}}}' > "$p/.pi/mcp.json"
fi
printf '{"mcpServers":{"fixture":{"command":"false","enabled":false}}}' > "$box/agent/mcp.json"
if [[ ${1:-} == --skill-sidebar-ui ]]; then
  mkdir -p "$p/.pi/skills/work/nested/code-review" "$p/.pi/skills/jy-image-video" "$box/agent/skills/engineering-plan"
  printf '%s\n' --- 'name: unknown-local' 'description: Direct fixture' 'disable-model-invocation: true' --- fixture > "$p/.pi/skills/work/unknown-local.md"
  # The SDK only auto-discovers loose Markdown at a skill root, not recursively.
  printf '{"skills":["%s"]}\n' "$p/.pi/skills/work/unknown-local.md" > "$p/.pi/settings.json"
  printf '%s\n' --- 'name: code-review' 'description: Nested fixture' --- fixture > "$p/.pi/skills/work/nested/code-review/SKILL.md"
  printf '%s\n' --- 'name: jy-image-video' 'description: Editing fixture' --- fixture > "$p/.pi/skills/jy-image-video/SKILL.md"
  printf '%s\n' --- 'name: engineering-plan' 'description: Global planning fixture' --- fixture > "$box/agent/skills/engineering-plan/SKILL.md"
  pkg="$box/fixture-fleet"
  mkdir -p "$pkg/skills/pkg-unknown" "$pkg/vendor/original/skills/pkg-review"
  printf '%s\n' '{"name":"fixture-fleet","version":"1.0.0","pi":{"skills":["./skills","./vendor/original/skills"]}}' > "$pkg/package.json"
  printf '%s\n' --- 'name: pkg-unknown' 'description: Packaged skill' --- fixture > "$pkg/skills/pkg-unknown/SKILL.md"
  printf '%s\n' --- 'name: pkg-review' 'description: Nested packaged review skill' --- fixture > "$pkg/vendor/original/skills/pkg-review/SKILL.md"
  npm="$box/agent/npm/node_modules/@fixture/skill-suite"
  mkdir -p "$npm/skills/npm-main" "$npm/vendor/skills/npm-vendor" \
    "$p/.pi/skills/alpha/review/alpha-review" "$p/.pi/skills/beta/review/beta-review"
  printf '%s\n' '{"name":"@fixture/skill-suite","version":"1.0.0","pi":{"skills":["./skills","./vendor/skills"]}}' > "$npm/package.json"
  for name in npm-main npm-vendor alpha-review beta-review; do
    case "$name" in
      npm-main) dir="$npm/skills/$name" ;; npm-vendor) dir="$npm/vendor/skills/$name" ;;
      alpha-review) dir="$p/.pi/skills/alpha/review/$name" ;; beta-review) dir="$p/.pi/skills/beta/review/$name" ;;
    esac
    printf '%s\n' --- "name: $name" 'description: Fixture skill' --- fixture > "$dir/SKILL.md"
  done
  printf '{"packages":["%s","npm:@fixture/skill-suite"]}\n' "$pkg" > "$box/agent/settings.json"
fi
if [[ ${1:-} == --switch-ui ]]; then
  mkdir -p "$p/.pi/skills/qa-other" "$p/.pi/skills/qa-manual"
  printf '%s\n' --- 'name: qa-other' 'description: Another fixture' --- 'Fixture only.' > "$p/.pi/skills/qa-other/SKILL.md"
  # Manual-only: loaded by the SDK, advertised to the model only through /skill:qa-manual.
  printf '%s\n' --- 'name: qa-manual' 'description: Manual-only fixture' 'disable-model-invocation: true' --- 'Fixture only.' > "$p/.pi/skills/qa-manual/SKILL.md"
fi
if [[ ${1:-} == --role-resources-ui ]]; then
  mkdir -p "$box/agent/agents" "$box/agent/skills/qa-global-skill" "$p/.pi/skills/qa-project-skill"
  rm -rf "$p/.pi/skills/sample" # Keep the role catalog to exactly two available entries.
  printf '%s\n' --- 'name: qa-inherited' 'description: QA inherited role' 'load_skills: true' 'skills: [qa-global-skill]' 'mcp: on' 'mcp_servers: [qa-global-mcp]' --- 'Inherited fixture prompt' > "$box/agent/agents/qa-inherited.md"
  printf '%s\n' --- 'name: qa-project-role' 'description: QA project role' 'load_skills: true' 'mcp: on' --- 'Project fixture prompt' > "$p/.pi/agents/qa-project-role.md"
  printf '%s\n' --- 'name: qa-global-skill' 'description: Global fixture' --- 'Fixture only.' > "$box/agent/skills/qa-global-skill/SKILL.md"
  printf '%s\n' --- 'name: qa-project-skill' 'description: Project fixture' --- 'Fixture only.' > "$p/.pi/skills/qa-project-skill/SKILL.md"
  printf '%s\n' '{"mcpServers":{"qa-global-mcp":{"command":"/usr/bin/false","enabled":true}}}' > "$box/agent/mcp.json"
  printf '%s\n' '{"mcpServers":{"qa-project-mcp":{"command":"/usr/bin/false","enabled":true}}}' > "$p/.pi/mcp.json"
fi
font=$(find "$root/node_modules/katex/dist/fonts" -name 'KaTeX_Main-Regular.woff2' | head -1); cp "$font" "$box/fixture.woff2"
printf "module.exports=new Proxy({},{get:()=>\"/* latin */\\\\n@font-face {font-family: 'Noto Sans Mono';font-weight:100 900;src:url(%s) format('woff2');}\"});\n" "$box/fixture.woff2" > "$box/font.cjs"
# Offline boundary: replace only the disposable app's external Google font.
node - "$box/app/app/layout.tsx" <<'JS'
const fs = require('node:fs'), path = process.argv[2];
const source = fs.readFileSync(path, 'utf8');
fs.writeFileSync(path, source.replace('import { Noto_Sans_Mono } from "next/font/google";', '').replace(/const notoSansMono = Noto_Sans_Mono\(\{[\s\S]*?\}\);/, 'const notoSansMono = { variable: "" };'));
JS
set -m
(cd "$box/app" && exec env -i PATH="$PATH" HOME="$box/home" PI_CODING_AGENT_DIR="$box/agent" NEXT_TELEMETRY_DISABLED=1 PI_OFFLINE=1 PI_WEB_SKIP_VERSION_CHECK=1 NEXT_FONT_GOOGLE_MOCKED_RESPONSES="$box/font.cjs" node node_modules/next/dist/bin/next dev -H 127.0.0.1 -p "$port") >"$box/dev.log" 2>&1 & pid=$!
for _ in {1..120}; do kill -0 "$pid"; curl -fsS "http://127.0.0.1:$port/api/sessions" >/dev/null 2>&1 && break; sleep 1; done
if [[ ${1:-} == --skill-sidebar-ui ]]; then
  node e2e/capabilities-skill-sidebar.mjs "$box" "$port"
elif [[ ${1:-} == --switch-ui ]]; then
  node e2e/capabilities-switches.mjs "$box" "$port"
elif [[ ${1:-} == --role-resources-ui ]]; then
  node e2e/capabilities-role-resources.mjs "$box" "$port"
elif [[ ${1:-} == --definition-ui ]]; then
  node e2e/capabilities-definition.mjs "$box" "$port"
elif [[ ${1:-} == --inline-ui ]]; then
  node e2e/capabilities-inline.mjs "$box" "$port"
elif [[ ${1:-} == --group-ui ]]; then
  node e2e/capabilities-groups.mjs "$box" "$port"
elif [[ ${1:-} == --policy-ui ]]; then
  node e2e/capabilities-policy.mjs "$box" "$port"
elif [[ ${1:-} == --next-ui ]]; then
  node e2e/capabilities-next.mjs "$box" "$port"
else
  node e2e/capabilities-details.mjs "$box" "$port"
  node e2e/capabilities-acceptance.mjs "$box" "$port"
fi
