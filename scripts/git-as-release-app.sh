#!/usr/bin/env bash
# Runs git with APP_TOKEN, the token of the release's GitHub App (release.yml), in place of the workflow's token that
# actions/checkout left in the repository's config: the empty value drops that header, the next one is ours.
set -euo pipefail
server="${GITHUB_SERVER_URL:-https://github.com}"
export GIT_CONFIG_COUNT=2
export GIT_CONFIG_KEY_0="http.$server/.extraheader" GIT_CONFIG_VALUE_0=""
export GIT_CONFIG_KEY_1="http.$server/.extraheader"
GIT_CONFIG_VALUE_1="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$APP_TOKEN" | base64 -w0)"
export GIT_CONFIG_VALUE_1
exec git "$@"
