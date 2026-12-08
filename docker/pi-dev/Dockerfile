# Pi dev container: Pi pinned to the version we build and evaluate on.
# Pi has no permission prompts and extensions run with full access, so Pi only ever runs in here.
#
# Lean by default (node:26-slim already has bash): Pi's default tools are read, bash, edit and write.
# For git/ripgrep/python inside the container, build with
#   --build-arg APT_PACKAGES="ca-certificates curl git ripgrep python3"
FROM node:26-slim

ARG PI_VERSION=1.8.0
ARG APT_PACKAGES=""

RUN if [ -n "$APT_PACKAGES" ]; then \
      apt-get update && apt-get install -y --no-install-recommends $APT_PACKAGES && rm -rf /var/lib/apt/lists/*; \
    fi

RUN npm install -g --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@${PI_VERSION}

# Pi's agent dir (models.json, settings, sessions) is mounted here.
ENV PI_CODING_AGENT_DIR=/pi-agent
WORKDIR /workspace
ENTRYPOINT ["pi"]
