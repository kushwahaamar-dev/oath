#!/bin/sh
# Pull the tasks out of the pinned AgentDojo, replay the payments, write results.json.
# The first run downloads AgentDojo into .venv. After that nothing needs a network.
set -eu
cd "$(dirname "$0")"

if ! .venv/bin/python -c "import agentdojo" 2>/dev/null; then
  uv venv --quiet .venv
  uv pip install --quiet -p .venv/bin/python -r requirements.txt
fi

.venv/bin/python extract.py groundtruth.json
(cd ../.. && npx tsc -b packages/sdk packages/sandbox)
node run.ts
