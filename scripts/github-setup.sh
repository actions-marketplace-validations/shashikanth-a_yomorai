#!/usr/bin/env bash
# One-time settings of the public repository, after the first push:
#
#   bash scripts/github-setup.sh shashikanth-a/yomorai
#
# - main: changes only through pull requests, the "CI passed" check required, no force-push, no deletion,
#   linear history. Reviews are not required while there is one maintainer (an author cannot approve their own
#   pull request); with a second, set required_approving_review_count to 1 and require_code_owner_review.
# - Squash merges only, branches deleted after merge.
# - Private vulnerability reporting, secret scanning with push protection, Dependabot alerts and updates.
#
# Idempotent: the ruleset is replaced if it exists. Needs `gh` logged in as an admin of the repository.
set -euo pipefail
REPO="${1:?usage: github-setup.sh owner/name}"

gh api -X PATCH "repos/$REPO" \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true -F has_discussions=true \
  -F 'security_and_analysis[secret_scanning][status]=enabled' \
  -F 'security_and_analysis[secret_scanning_push_protection][status]=enabled' >/dev/null
gh api -X PUT "repos/$REPO/private-vulnerability-reporting" >/dev/null
gh api -X PUT "repos/$REPO/vulnerability-alerts" >/dev/null
gh api -X PUT "repos/$REPO/automated-security-fixes" >/dev/null

ruleset=$(cat <<'JSON'
{
  "name": "main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 0,
        "require_code_owner_review": false,
        "dismiss_stale_reviews_on_push": true,
        "require_last_push_approval": false,
        "required_review_thread_resolution": true } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [ { "context": "CI passed" } ] } }
  ]
}
JSON
)
existing=$(gh api "repos/$REPO/rulesets" --jq '.[] | select(.name == "main") | .id' || true)
if [ -n "$existing" ]; then
  echo "$ruleset" | gh api -X PUT "repos/$REPO/rulesets/$existing" --input - >/dev/null
else
  echo "$ruleset" | gh api -X POST "repos/$REPO/rulesets" --input - >/dev/null
fi
echo "$REPO: main protected (pull requests, CI passed, no force-push or deletion, linear history); security features on."
