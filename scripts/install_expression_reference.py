"""Install a pinned private release into the protected staging MCP function after artifact transfer."""

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from promote_vercel import Vercel


def require_protected_project():
    team = os.environ["VERCEL_ORG_ID"]
    project_id = os.environ["VERCEL_PROJECT_ID"]
    api = Vercel(os.environ["VERCEL_TOKEN"], team)
    project = api.request(f"/v9/projects/{project_id}")
    if project.get("accountId") != team or project.get("id") != project_id:
        raise ValueError("Staging project identity mismatch")
    mode = (project.get("ssoProtection") or {}).get("deploymentType")
    if mode == "all":
        return
    if mode == "all_except_custom_domains":
        domains = api.request(f"/v9/projects/{project_id}/domains")
        if (not (domains.get("pagination") or {}).get("next") and domains.get("domains")
                and all(item["name"].endswith(".vercel.app") for item in domains["domains"])):
            return
    raise ValueError("The agent reference requires protected deployment URLs and staging aliases")


def install(root, api_repo):
    pin = json.loads((root/".docs-build/expression-pin.json").read_text())
    if not re.fullmatch(r"metahuman-expressions-[\d-]+-v\d+", pin["tag"]) or pin["asset"] != "expressions-v1.json":
        raise ValueError("Invalid build pin")
    private = subprocess.check_output(["gh","api",f"repos/{api_repo}","--jq",".private"],text=True).strip()
    if private != "true":
        raise ValueError("Expression material requires a private archive")
    folder = root/".vercel/output/functions/api"
    functions = [folder/"mcp.func", folder/"mcp.rsc.func"]
    if not (functions[0]/".vc-config.json").is_file():
        raise FileNotFoundError("Missing prebuilt MCP function")
    with tempfile.TemporaryDirectory() as scratch:
        subprocess.run(["gh","release","download",pin["tag"],"--repo",api_repo,"--pattern",pin["asset"],"--dir",scratch],check=True)
        asset = Path(scratch)/pin["asset"]
        if hashlib.sha256(asset.read_bytes()).hexdigest() != pin["sha256"]:
            raise ValueError("Expression reference checksum mismatch")
        for fn in functions:
            if (fn/".vc-config.json").is_file():
                target=fn/".agent-reference"
                target.mkdir(exist_ok=True)
                shutil.copyfile(asset,target/pin["asset"])


if __name__ == "__main__":
    if os.environ["DOCS_CHANNEL"] != "staging":
        raise ValueError("The private reference is staging-only")
    if sys.argv[1:] == ["check-protection"]:
        require_protected_project()
    elif sys.argv[1:] == ["install"]:
        install(Path.cwd(),os.environ["DOCS_ARCHIVE_REPO"])
    else:
        raise SystemExit("Expected check-protection or install")
