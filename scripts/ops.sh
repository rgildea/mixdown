# shellcheck shell=bash
# Shell helpers for production's storage and tokens (#842). Source it from ~/.zshrc (zsh or bash); setup and
# `.env.ops`: docs/development.md, "Ops helpers". Sourcing only defines these functions and MIXDOWN_ROOT.
#
# Keys live in 1Password. `.env.ops` names them, and `op run` fills them in for one command only, so they never sit in
# the terminal's environment. No helper passes a secret as an argument, where the process list would show it.

# This checkout, from this file's own path (zsh gives a sourced file's path in $0, bash in BASH_SOURCE).
MIXDOWN_ROOT=${BASH_SOURCE[0]:-$0}
[[ $MIXDOWN_ROOT == /* ]] || MIXDOWN_ROOT=$PWD/$MIXDOWN_ROOT
MIXDOWN_ROOT=${MIXDOWN_ROOT%/scripts/ops.sh}

# r2 <token> <method> <bucket/key> [curl options]: one signed request to R2; prints the status, method and path.
# Needs op and .env.ops. Tokens: prod, preview, backup-source, backup-target.
r2() {
  if [[ $# -lt 3 ]]; then echo "usage: r2 <token> <method> <bucket/key> [curl options]" >&2; return 2; fi
  # curl -X HEAD waits for a body that never comes.
  if [[ $2 == HEAD ]]; then echo "r2 can't send HEAD: use r2head <token> <bucket/key>" >&2; return 2; fi
  local token=$1 method=$2 object=$3
  shift 3
  _r2_curl "$token" "$object" -o /dev/null -w "%{http_code} $method $object\n" -X "$method" "$@"
}

# r2head <token> <bucket/key>: one object's status and stored SHA-256. Needs op and .env.ops; tokens as for r2.
r2head() {
  if [[ $# -ne 2 ]]; then echo "usage: r2head <token> <bucket/key>" >&2; return 2; fi
  _r2_curl "$1" "$2" -I -H "x-amz-checksum-mode: ENABLED" | grep -i -e '^HTTP' -e 'checksum-sha256'
}

# cf_group <name, URL-encoded>: the id of a Cloudflare permission group. Needs `npx cf auth login`.
cf_group() {
  if [[ ! -x $MIXDOWN_ROOT/node_modules/.bin/cf ]]; then
    echo "cf is missing: run npm install in $MIXDOWN_ROOT" >&2
    return 1
  fi
  "$MIXDOWN_ROOT/node_modules/.bin/cf" accounts tokens permission-groups list --name "$1" | jq -er '.[0].id'
}

# cf_bucket_policy <group id> <bucket>: the JSON policy limiting a token to one bucket. Needs CLOUDFLARE_ACCOUNT_ID.
cf_bucket_policy() {
  if [[ $# -ne 2 || -z $1 || -z ${CLOUDFLARE_ACCOUNT_ID:-} ]]; then
    echo "usage: cf_bucket_policy <group id> <bucket>, with CLOUDFLARE_ACCOUNT_ID set" >&2
    return 2
  fi
  printf '[{"effect":"allow","permission_groups":[{"id":"%s"}],"resources":{"com.cloudflare.edge.r2.bucket.%s_default_%s":"*"}}]' \
    "$1" "$CLOUDFLARE_ACCOUNT_ID" "$2"
}

# s3keys: reads a new Cloudflare token's JSON on stdin, prints its S3 pair `<Access Key ID> <Secret>`. Needs jq.
s3keys() {
  local created
  created=$(jq -r 'select(.id and .value) | "\(.id) \(.value)"')
  if [[ -z $created ]]; then echo "s3keys: no new token on stdin" >&2; return 1; fi
  echo "${created%% *} $(printf %s "${created#* }" | shasum -a 256 | cut -d' ' -f1)"
}

# gh_secret_pair <environment> <prefix>: then paste one s3keys line; saves it as the two <prefix>_* secrets of that
# GitHub environment. Needs gh's login.
gh_secret_pair() {
  if [[ $# -ne 2 ]]; then echo "usage: gh_secret_pair <environment> <prefix>, then paste the s3keys line" >&2; return 2; fi
  local id secret
  read -r id secret
  if [[ -z $secret ]]; then echo "gh_secret_pair: expected <Access Key ID> <Secret>" >&2; return 1; fi
  printf %s "$id" | gh secret set "$2_ACCESS_KEY_ID" --env "$1" --repo rgildea/mixdown &&
    printf %s "$secret" | gh secret set "$2_SECRET_ACCESS_KEY" --env "$1" --repo rgildea/mixdown
}

# _r2_curl <token> <bucket/key> <curl options>: the signed request behind r2 and r2head. No default token: two reach
# mixdown-dev, and nothing should use production's write token by accident.
_r2_curl() {
  local vars object=$2
  case $1 in
    prod) vars=R2_PROD ;;
    preview) vars=R2_PREVIEW ;;
    backup-source) vars=R2_BACKUP_SOURCE ;;
    backup-target) vars=R2_BACKUP_TARGET ;;
    *) echo "Unknown R2 token '$1': use prod, preview, backup-source or backup-target" >&2; return 2 ;;
  esac
  shift 2
  # The inner bash gets the variables' names and reads the values from op's environment. curl gets the key pair as a
  # config file on a pipe (printf is a builtin, so no process holds it as an argument); stdin stays free for a body.
  # shellcheck disable=SC2016
  op run --env-file="$MIXDOWN_ROOT/.env.ops" -- bash -c '
    id=${!1} secret=${!2} object=$3
    if [[ -z $id || -z $secret || -z $R2_ACCOUNT_ID ]]; then
      echo "Set R2_ACCOUNT_ID, $1 and $2 in .env.ops" >&2
      exit 1
    fi
    shift 3
    curl -sS -K <(printf "user = \"%s:%s\"\n" "$id" "$secret") --aws-sigv4 "aws:amz:auto:s3" \
      -H "x-amz-content-sha256: UNSIGNED-PAYLOAD" "$@" "https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com/$object"
  ' r2 "${vars}_ACCESS_KEY_ID" "${vars}_SECRET_ACCESS_KEY" "$object" "$@"
}
