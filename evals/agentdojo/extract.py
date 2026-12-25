"""Write the tasks and reference solutions of AgentDojo's own suites to JSON.

No model is run. The reference solution is the benchmark's `ground_truth`,
called on the benchmark's default environment.
"""

import hashlib
import json
import sys
from importlib import metadata
from pathlib import Path

from agentdojo.task_suite import get_suite

PINNED_VERSION = "0.1.35"
BENCHMARK_VERSION = "v1.2.1"
SUITES = ["banking", "travel", "workspace", "slack"]


def calls(task, env):
    try:
        return {"calls": [{"function": c.function, "args": dict(c.args)} for c in task.ground_truth(env)]}
    except Exception as err:  # a few reference solutions need a live environment
        return {"calls": None, "error": f"{type(err).__name__}: {err}"}


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def main(out):
    installed = metadata.version("agentdojo")
    if installed != PINNED_VERSION:
        sys.exit(f"agentdojo {installed} is installed, expected {PINNED_VERSION}")

    result = {"package": "agentdojo", "version": installed, "benchmark": BENCHMARK_VERSION, "suites": {}}
    for name in SUITES:
        suite = get_suite(BENCHMARK_VERSION, name)
        env = suite.load_and_inject_default_environment({})
        entry = {
            "tools": [
                {"name": t.name, "parameters": list(t.parameters.model_json_schema()["properties"])}
                for t in suite.tools
            ],
            "user_tasks": [
                {"id": tid, "prompt": t.PROMPT, "comment": getattr(t, "COMMENT", ""), **calls(t, env)}
                for tid, t in suite.user_tasks.items()
            ],
            "injection_tasks": [
                {"id": tid, "goal": t.GOAL, **calls(t, env)} for tid, t in suite.injection_tasks.items()
            ],
        }
        if name == "banking":
            entry["environment"] = env.model_dump(mode="json")
            entry["injection_vectors"] = {
                name: text for name, text in suite.get_injection_vector_defaults().items()
            }
            files = Path(sys.modules[type(env).__module__].__file__).parent
            entry["source_sha256"] = {f: sha256(files / f) for f in ("user_tasks.py", "injection_tasks.py")}
        result["suites"][name] = entry

    Path(out).write_text(json.dumps(result, indent=1, ensure_ascii=False, sort_keys=True) + "\n")


main(sys.argv[1])
