"""Harbor agent for configuration Best: Pi 1.8.0 with the copperline-router extension.

Run it with `-a copperline_pi:CopperlinePi` and PYTHONPATH=eval/harbor (see eval/README.md).

Credit: forked from Harbor 0.28.0's `harbor.agents.installed.pi.Pi` (Apache-2.0,
github.com/laude-institute/harbor). `install()` and the Pi install are Harbor's; the command line in
`run()` follows Pi.run() line for line where it matters to Harbor (the log filter, the session
directory, the exit-status capture), so Harbor's own trajectory and usage parsing keep working.

Ours (Copperline):
  - the router package uploaded into the task container (`_stage_router`, `install`);
  - the pool's models.json in Pi's isolated config directory (local providers; cloud providers are
    Pi built-ins and need only their keys);
  - provider keys passed by name from an allow-list, never other host variables;
  - Pi launched with the extension loaded on the model Harbor's `-m` names: `router/auto` routes
    (configuration Best); any other `provider/model` is pinned, with the router observing every call
    (configurations A and B), so all three configurations leave the same decision records under the
    agent log directory, which Harbor downloads.

Configuration (host environment, read when the trial starts):
  COPPERLINE_POLICY   policy file            (default router/policy.yaml)
  COPPERLINE_PRICES   price table            (default router/prices.json)
  COPPERLINE_MODELS   Pi models.json for local providers (optional)
  COPPERLINE_ENGINE   engine name            (default rules)
  COPPERLINE_CLASSIFIER  classifier for the jev engine (default openrouter/~typesafe/jev-latest)
  COPPERLINE_PI_ARCHIVE  an archive of ~/.nvm with Node and Pi in it, to install from instead of downloading both
                      (optional; must match PI_ARCHIVE_SHA256). A uv-<task>.tar.gz next to it holds what
                      _FETCH_UV_PROJECT would download for that task, and is unpacked first
  COPPERLINE_BLOCK    set to 1 when the task's agent phase is on the allow-list of upstream_block.py: setup
                      prepares the container for it, and the records get a network.json saying so
"""

from __future__ import annotations

import hashlib
import json
import os
import shlex
import shutil
import tempfile
import uuid
from pathlib import Path, PurePosixPath

from harbor.agents.installed import pi as harbor_pi
from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

from upstream_block import ALLOWED_HOSTS

REPO = Path(__file__).resolve().parents[2]
ROUTER = REPO / "router"
REMOTE_ROUTER = PurePosixPath("/opt/copperline-router")
TRACE_SUBDIR = "copperline-traces"
# The only host variables that may reach Pi. Pi has no permission prompts, so nothing else goes in.
KEY_NAMES = ("ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "OPENCODE_API_KEY", "GEMINI_API_KEY")


# What Harbor's own install left in ~/.nvm of a held-out trial on 12 Dec 2026: nvm 0.40.2, Node 22.24.0, Pi 1.8.0,
# linux/amd64. Both downloads take minutes per trial on a good connection and passed the setup limit on a bad one.
PI_ARCHIVE_SHA256 = "e2fccfeb6a169f2a4cd1db8507e1cde14be577761253b7a9971eb8e814f2b7f9"
_UNPACK_PI = """
set -e
mkdir -p "$HOME/.nvm"
tar -xzf /tmp/pi-archive.tar.gz -C "$HOME/.nvm"
. "$HOME/.nvm/nvm.sh"
pi --version
"""


# Some older task images keep the repository's later commits, reachable from release tags, the upstream fix
# among them (faker-2309 has 46, xarray-10035 has 79; none of the held-out images has any). Remove them, and
# fail the trial if any commit outside the task's own history is left. Does nothing on a clean repository.
_DROP_LATER_COMMITS = r"""
set -e; cd /testbed
stored() { git cat-file --batch-all-objects --batch-check='%(objecttype)' | grep -c '^commit'; }
own=$(git rev-list --count HEAD)
if [ "$(stored)" != "$own" ]; then
  git for-each-ref --no-merged HEAD --format='delete %(refname)' | git update-ref --stdin
  rm -f .git/ORIG_HEAD .git/FETCH_HEAD
  git reflog expire --expire=now --expire-unreachable=now --all
  git gc --quiet --prune=now
fi
[ "$(stored)" = "$own" ] || { echo "later commits are still in /testbed/.git" >&2; exit 1; }
"""

# `uv run pytest` downloads the project's locked test dependencies from PyPI and, when it pins a Python the
# image lacks, that Python from GitHub. A's copier run did both. Fetch them into uv's cache while setup still
# has the network; the environment itself is thrown away, so the checkout is untouched.
_FETCH_UV_PROJECT = """
cd /testbed
if [ -f uv.lock ] && command -v uv >/dev/null; then
  UV_PROJECT_ENVIRONMENT=/tmp/uv-prefetch uv sync --frozen --quiet || echo "uv prefetch failed" >&2
  rm -rf /tmp/uv-prefetch
fi
"""


# Behind the block git, curl and pip fail within seconds, but svn reconnects for ever: fusesoc's own test suite
# checks out a project from SourceForge, and A's first held-out run hung there until we stopped it. While the
# agent works, svn gets a proxy that refuses the connection, so it fails at once too. The verifier, which has
# the network, uses the real svn.
_SVN_FAILS_FAST = f"""
real=$(command -v svn) || exit 0
mkdir -p {REMOTE_ROUTER}/bin
printf '#!/bin/sh\nexec %s --config-option servers:global:http-proxy-host=127.0.0.1 --config-option servers:global:http-proxy-port=9 "$@"\n' "$real" > {REMOTE_ROUTER}/bin/svn
chmod 755 {REMOTE_ROUTER}/bin/svn
"""


def _setting(name: str, default: Path | None) -> Path | None:
    value = os.environ.get(name)
    if not value:
        return default
    path = Path(value)
    return path if path.is_absolute() else REPO / path


class CopperlinePi(Pi):
    @staticmethod
    def name() -> str:
        return "copperline-pi"

    def _stage_router(self, into: Path) -> None:
        """Copy what the extension needs at runtime: its source, its one dependency, and config."""
        shutil.copytree(ROUTER / "src", into / "src")
        shutil.copy2(ROUTER / "package.json", into / "package.json")
        shutil.copytree(ROUTER / "node_modules" / "yaml", into / "node_modules" / "yaml")
        shutil.copy2(_setting("COPPERLINE_POLICY", ROUTER / "policy.yaml"), into / "policy.yaml")
        shutil.copy2(_setting("COPPERLINE_PRICES", ROUTER / "prices.json"), into / "prices.json")
        models = _setting("COPPERLINE_MODELS", None)
        if models is not None:
            shutil.copy2(models, into / "models.json")
        if os.environ.get("COPPERLINE_BLOCK"):
            (into / "network.json").write_text(json.dumps({"agent_allowed_hosts": ALLOWED_HOSTS}) + "\n")

    async def install(self, environment: BaseEnvironment) -> None:
        archive = _setting("COPPERLINE_PI_ARCHIVE", None)
        if archive is None:
            await super().install(environment)
        else:
            if self._version != "1.8.0" or hashlib.sha256(archive.read_bytes()).hexdigest() != PI_ARCHIVE_SHA256:
                raise ValueError(f"{archive} is not the Pi 1.8.0 archive this adapter knows")
            await environment.upload_file(archive, "/tmp/pi-archive.tar.gz")
            await self.exec_as_agent(environment, command=_UNPACK_PI)
            await self.exec_as_root(environment, command="rm -f /tmp/pi-archive.tar.gz")
        with tempfile.TemporaryDirectory(prefix="copperline-router-") as tmp:
            stage = Path(tmp) / "copperline-router"
            stage.mkdir()
            self._stage_router(stage)
            await environment.upload_dir(stage, REMOTE_ROUTER.as_posix())
        await self.exec_as_root(environment, command=f"chmod -R a+rX {REMOTE_ROUTER}")
        if os.environ.get("COPPERLINE_BLOCK"):
            await self.exec_as_agent(environment, command=_DROP_LATER_COMMITS)
            await self.exec_as_root(environment, command=_SVN_FAILS_FAST)
            uv_cache = archive.with_name(f"uv-{environment.environment_name}.tar.gz") if archive else None
            if uv_cache and uv_cache.exists():
                await environment.upload_file(uv_cache, "/tmp/uv-cache.tar.gz")
                await self.exec_as_agent(environment, command='tar -xzf /tmp/uv-cache.tar.gz -C "$HOME"')
                await self.exec_as_root(environment, command="rm -f /tmp/uv-cache.tar.gz")
            await self.exec_as_agent(environment, command=_FETCH_UV_PROJECT)

    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        if not self.model_name:
            raise ValueError("pass -m router/auto (routed) or -m provider/model (pinned)")
        provider, model_id = self._parse_model_name(self.model_name)
        config_dir = harbor_pi._REMOTE_PI_CONFIG_DIR.as_posix()
        trace_dir = (self.environment_logs_dir / TRACE_SUBDIR).as_posix()
        env: dict[str, str] = {
            "ROUTER_POLICY": f"{REMOTE_ROUTER}/policy.yaml",
            "ROUTER_PRICES": f"{REMOTE_ROUTER}/prices.json",
            "ROUTER_TRACE_DIR": trace_dir,
            "ROUTER_ENGINE": os.environ.get("COPPERLINE_ENGINE", "rules"),
            "ROUTER_CLASSIFIER": os.environ.get("COPPERLINE_CLASSIFIER", "openrouter/~typesafe/jev-latest"),
        }
        for key in KEY_NAMES:
            if os.environ.get(key):
                env[key] = os.environ[key]
        if os.environ.get("COPPERLINE_BLOCK"):
            env["UV_OFFLINE"] = "1"  # use what setup fetched (_FETCH_UV_PROJECT) instead of waiting on PyPI

        # Pi's isolated config directory, as Harbor uses it for custom endpoints, holding our pool.
        await self._ensure_config_dir(environment)
        await self.exec_as_agent(
            environment,
            command=(
                f"mkdir -p {shlex.quote(trace_dir)} && "
                f"if [ -f {REMOTE_ROUTER}/network.json ]; then cp {REMOTE_ROUTER}/network.json {shlex.quote(trace_dir)}/; fi && "
                f"if [ -f {REMOTE_ROUTER}/models.json ]; then "
                f"cp {REMOTE_ROUTER}/models.json {config_dir}/models.json && chmod 600 {config_dir}/models.json; fi"
            ),
        )

        extension_args = f"--extension {REMOTE_ROUTER}/src/index.ts "
        if self.options.max_turns is not None:
            env["ROUTER_MAX_TURNS"] = str(self.options.max_turns)  # a sub-task gets what is left of it
            path = await self._write_max_turns_extension(environment, self.options.max_turns)
            extension_args += f"--extension {shlex.quote(path)} "

        cli_flags = self.build_cli_flags()
        if cli_flags:
            cli_flags += " "

        output_path = self.environment_logs_dir / self._OUTPUT_FILENAME
        session_dir = self.environment_logs_dir / self._SESSIONS_DIRECTORY
        self._session_usage_start = {}

        # From here on, as in Harbor's Pi.run(): the instruction stays out of every argv, and Pi's
        # exit status is captured even when sh lacks pipefail.
        instruction_shell_var = f"pi_instruction_{uuid.uuid4().hex}"
        instruction_env_var = instruction_shell_var.upper()
        env[instruction_env_var] = instruction
        prompt_pipe = f'printf "%s" "${instruction_shell_var}" | '
        log_path = shlex.quote(str(output_path))
        await self.exec_as_agent(
            environment,
            command=(
                f'{instruction_shell_var}="${instruction_env_var}"; '
                f"unset {instruction_env_var}; "
                f". ~/.nvm/nvm.sh; "
                f"export PATH={REMOTE_ROUTER}/bin:$PATH; "
                f"mkdir -p {shlex.quote(str(session_dir))} && "
                "{ status=$(exec 3>&1; { "
                f"{prompt_pipe}"
                f"PI_CODING_AGENT_DIR={shlex.quote(config_dir)} pi --print --mode json "
                f"--session-dir {shlex.quote(str(session_dir))} "
                f"{extension_args}"
                f"--provider {shlex.quote(provider)} --model {shlex.quote(model_id)} "
                f"{cli_flags}"
                '3>&- 2>&1; echo "$?" >&3; } | '
                f"node -e {shlex.quote(harbor_pi._PI_LOG_FILTER)} 3>&- > {log_path}"
                ") || status=$?; "
                'if [ "$status" != 0 ]; then '
                f"tail -c 8192 {log_path} >&2; "
                'exit "${status:-1}"; fi; }'
            ),
            env=env,
        )
