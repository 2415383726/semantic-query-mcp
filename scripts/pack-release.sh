#!/usr/bin/env bash
set -euo pipefail

# Standardized local release packager for semantic-query-mcp.
# Usage:
#   bash scripts/pack-release.sh <version> [--split]
# Example:
#   bash scripts/pack-release.sh 0.2.0
#   bash scripts/pack-release.sh 0.3.0 --split

APP_NAME="semantic-query-mcp"
VERSION="${1:-}"
SPLIT_MODE="${2:-}"

if [[ -z "$VERSION" ]]; then
  echo "Usage: bash scripts/pack-release.sh <version> [--split]" >&2
  exit 1
fi

IMAGE_REF="${APP_NAME}:${VERSION}"
OUT_DIR="release/${VERSION}"
IMAGE_ARCHIVE="${APP_NAME}-${VERSION}-linux-amd64.tar.gz"
BUNDLE_ARCHIVE="${APP_NAME}-${VERSION}-bundle.tar"

if ! docker image inspect "$IMAGE_REF" >/dev/null 2>&1; then
  echo "Error: Docker image '${IMAGE_REF}' not found locally." >&2
  echo "Build or tag it first, e.g.: docker tag ${APP_NAME}:latest ${IMAGE_REF}" >&2
  exit 1
fi

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

echo "==> Exporting Docker image ${IMAGE_REF} -> ${OUT_DIR}/${IMAGE_ARCHIVE}"
docker save "$IMAGE_REF" | gzip -9 > "${OUT_DIR}/${IMAGE_ARCHIVE}"

cp README.md DEPLOY.md .env.example LICENSE "${OUT_DIR}/"

(
  cd "$OUT_DIR"
  sha256sum "${IMAGE_ARCHIVE}" > SHA256SUMS.image
  tar -cf "${BUNDLE_ARCHIVE}" \
    README.md DEPLOY.md .env.example LICENSE \
    "${IMAGE_ARCHIVE}" SHA256SUMS.image
  sha256sum "${BUNDLE_ARCHIVE}" > SHA256SUMS.bundle

  if [[ "$SPLIT_MODE" == "--split" ]]; then
    split -b 39M -d -a 3 "${BUNDLE_ARCHIVE}" "${BUNDLE_ARCHIVE}."
    sha256sum "${BUNDLE_ARCHIVE}".* > SHA256SUMS.parts
  fi
)

echo "==> Release ${VERSION} ready at ${OUT_DIR}/"
ls -lh "${OUT_DIR}/"
