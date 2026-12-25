#!/usr/bin/env bash
# Uploads a commit's reports to the `igan-reports` R2 bucket, served at
# https://vitest.igan.dev/<package>/<sha>/ (see atmospherics' `sites/vitest.igan.dev/worker/index.ts`):
#
#   upload-reports.sh <package> <sha> <folder> [--latest]
#
# `--latest` then makes them main's latest, at https://vitest.igan.dev/<package>/. The files go first
# and the pointer last, so a reader never gets half a report. Only `curl` is needed: CI runs this
# without installing anything. A copy of atmospherics' `sites/vitest.igan.dev/scripts/upload-reports.sh`.
#
# R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are an R2 API token's S3 credentials,
# limited to reading and writing that bucket.
set -euo pipefail

name="${1:?package}"
sha="${2:?sha}"
folder="${3:?folder}"
latest="${4:-}"

: "${R2_ACCOUNT_ID:?}" "${R2_ACCESS_KEY_ID:?}" "${R2_SECRET_ACCESS_KEY:?}"

if [[ ! "${name}" =~ ^[a-z0-9-]+$ || ! "${sha}" =~ ^[0-9a-f]{40}$ ]]; then
  echo "A package is lowercase letters, digits and dashes, a sha is 40 hex characters." >&2
  exit 1
fi

# NOTE: Only plain files and folders are uploaded, a link could point at anything on this machine.
if [ ! -f "${folder}/index.html" ] || [ -n "$(find "${folder}" ! -type f ! -type d)" ]; then
  echo "${folder} is missing its index.html or has something other than files and folders." >&2
  exit 1
fi

bucket="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${R2_BUCKET:-igan-reports}"

put() {
  curl --fail-with-body --silent --show-error --retry 3 \
    --aws-sigv4 "aws:amz:auto:s3" --user "${R2_ACCESS_KEY_ID}:${R2_SECRET_ACCESS_KEY}" \
    --header "x-amz-content-sha256: UNSIGNED-PAYLOAD" --header "content-type: $3" \
    --upload-file "$2" "${bucket}/$1" > /dev/null
}

type_of() {
  case "$1" in
    *.html) echo "text/html; charset=utf-8" ;;
    *.js) echo "text/javascript; charset=utf-8" ;;
    *.json) echo "application/json" ;;
    *.css) echo "text/css; charset=utf-8" ;;
    *.png) echo "image/png" ;;
    *.svg) echo "image/svg+xml" ;;
    *.woff2) echo "font/woff2" ;;
    *.txt) echo "text/plain; charset=utf-8" ;;
    *) echo "application/octet-stream" ;;
  esac
}

count=0
while IFS= read -r -d "" file; do
  path="${file#"${folder}"/}"
  put "${name}/${sha}/${path}" "${file}" "$(type_of "${path}")"
  count=$((count + 1))
done < <(find "${folder}" -type f -print0)

if [ "${latest}" = "--latest" ]; then
  printf "%s" "${sha}" > "${TMPDIR:-/tmp}/latest-${sha}"
  put "${name}/latest" "${TMPDIR:-/tmp}/latest-${sha}" "text/plain; charset=utf-8"
  rm -f "${TMPDIR:-/tmp}/latest-${sha}"
fi

echo "Uploaded ${count} files: https://vitest.igan.dev/${name}/${sha}/${latest:+ (and https://vitest.igan.dev/${name}/)}"
