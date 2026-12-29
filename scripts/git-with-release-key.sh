#!/usr/bin/env bash
# Runs git with the release's deploy key (release.yml): the key in RELEASE_DEPLOY_KEY is on the bypass list of main's
# merge queue rule, the workflow's own token cannot be. The word `release-remote` in the arguments is the repository
# over ssh. The key is a file only while git runs. GitHub's host keys come from its API (GH_TOKEN), over TLS.
set -euo pipefail
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
(umask 077 && printf '%s\n' "$RELEASE_DEPLOY_KEY" > "$dir/key")
gh api meta --jq '.ssh_keys[] | "github.com " + .' > "$dir/known_hosts"
export GIT_SSH_COMMAND="ssh -i $dir/key -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$dir/known_hosts"
git "${@/#release-remote/git@github.com:$GITHUB_REPOSITORY.git}"
