#!/usr/bin/env bash
#
# Installs favo on macOS and Linux, with nothing but curl and gzip.
#
#   curl -fsSL https://favo.irwinarruda.com/install.sh | bash
#   curl -fsSL https://favo.irwinarruda.com/install.sh | bash -s -- 0.22.0
#
# FAVO_VERSION      the version to install, instead of the newest release
# FAVO_INSTALL_DIR  the folder to install into, instead of ~/.favo/bin with a
#                   link in ~/.local/bin
set -euo pipefail

fail() {
  echo "favo: $*" >&2
  exit 1
}

need() {
  command -v "$1" > /dev/null 2>&1 || fail "$1 is needed to install favo, and it is not on your PATH."
}

detect_target() {
  local system machine
  system="$(uname -s)"
  machine="$(uname -m)"

  case "${system}" in
    Darwin) system=darwin ;;
    Linux) system=linux ;;
    *) fail "this script is for macOS and Linux, not ${system}. On Windows, run in PowerShell: irm https://favo.irwinarruda.com/install.ps1 | iex" ;;
  esac
  case "${machine}" in
    arm64 | aarch64) machine=arm64 ;;
    x86_64 | amd64) machine=x64 ;;
    *) fail "there is no favo for ${machine}. It runs on arm64 and x64." ;;
  esac

  # A terminal running under Rosetta reports Intel on an Apple Silicon Mac.
  if [[ "${system}-${machine}" == darwin-x64 && "$(sysctl -n sysctl.proc_translated 2> /dev/null || true)" == 1 ]]; then
    machine=arm64
  fi
  if [[ "${system}" == linux ]] && { ldd --version 2>&1 || true; } | grep -qi musl; then
    fail "Alpine and other musl systems are not supported yet, because favo needs glibc."
  fi

  echo "${system}-${machine}"
}

# GitHub sends releases/latest to the newest tag. Reading that address needs no
# API call, so it has no rate limit.
latest_version() {
  local url
  url="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "${1%/download}/latest")" ||
    fail "could not reach GitHub to find the newest release."
  [[ "${url}" == */tag/v* ]] || fail "could not find the newest release at ${url}."
  echo "${url##*/tag/v}"
}

sha256_of() {
  if command -v sha256sum > /dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum > /dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "sha256sum or shasum is needed to check the download, and neither is on your PATH."
  fi
}

# Compares the folders themselves, so a trailing slash or a link in either name
# makes no difference.
is_on_path() {
  local entries entry
  IFS=: read -ra entries <<< "${PATH}"
  for entry in "${entries[@]}"; do
    [[ ! "${entry}" -ef "$1" ]] || return 0
  done
  return 1
}

explain_path() {
  local folder="$1" found
  if ! is_on_path "${folder}"; then
    echo
    echo "${folder} is not on your PATH yet. Add it, then open a new terminal:"
    case "${SHELL:-}" in
      */fish) echo "  fish_add_path \"${folder}\"" ;;
      */zsh) echo "  echo 'export PATH=\"${folder}:\$PATH\"' >> ~/.zshrc" ;;
      *) echo "  echo 'export PATH=\"${folder}:\$PATH\"' >> ~/.bashrc" ;;
    esac
    return
  fi
  found="$(command -v favo || true)"
  if [[ -n "${found}" && ! "${found}" -ef "${folder}/favo" ]]; then
    echo
    echo "Another favo comes first on your PATH: ${found}. Remove it to use this one."
  fi
}

# Everything runs from here, called on the last line, so a download of this
# script that stops halfway runs nothing.
main() {
  local releases version target asset progress expected actual bin installed folder link previous
  need curl
  need gzip

  releases="${FAVO_RELEASE_BASE_URL:-https://github.com/irwinarruda/favo-cli/releases/download}"
  releases="${releases%/}"
  target="$(detect_target)"
  version="${1:-${FAVO_VERSION:-}}"
  version="${version#v}"
  [[ -n "${version}" ]] || version="$(latest_version "${releases}")"
  [[ "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "\"${version}\" is not a version. Use one like 0.22.0."
  asset="favo-${target}.gz"
  link="${HOME}/.local/bin/favo"
  [[ -n "${FAVO_INSTALL_DIR:-}" || -L "${link}" || ! -e "${link}" ]] ||
    fail "${link} is not a link, so it was left alone and nothing was installed. Move it away, then run this again."

  # Not local: the trap runs after this function is gone.
  temporary="$(mktemp -d)"
  staged=""
  trap 'rm -rf "${temporary}" ${staged:+"${staged}"}' EXIT

  echo "Downloading favo ${version} for ${target}..."
  curl -fsSL -o "${temporary}/SHA256SUMS" "${releases}/v${version}/SHA256SUMS" ||
    fail "could not download favo ${version}. Is it in https://github.com/irwinarruda/favo-cli/releases?"
  progress=-sS
  [[ ! -t 2 ]] || progress=--progress-bar
  curl -fL "${progress}" -o "${temporary}/${asset}" "${releases}/v${version}/${asset}" ||
    fail "could not download ${asset} from favo ${version}."

  expected="$(awk -v asset="${asset}" '$2 == asset { print tolower($1) }' "${temporary}/SHA256SUMS")"
  [[ -n "${expected}" ]] || fail "favo ${version} publishes no hash for ${asset}, so it was not installed."
  actual="$(sha256_of "${temporary}/${asset}")"
  [[ "${actual}" == "${expected}" ]] || fail "${asset} does not match its published hash, so it was not installed."

  bin="${FAVO_INSTALL_DIR:-${HOME}/.favo/bin}"
  mkdir -p -- "${bin}" || fail "could not create ${bin}."
  # With CDPATH set, cd can open another folder of that name, and prints it.
  bin="$(CDPATH='' cd -- "${bin}" && pwd)"

  # Unpacked beside the final file, so the last step is one rename and a favo
  # that is running keeps running.
  staged="$(mktemp "${bin}/favo.new.XXXXXX")" || fail "could not write to ${bin}."
  gzip -dc "${temporary}/${asset}" > "${staged}" || fail "could not write to ${bin}."
  chmod 755 "${staged}"
  installed="$("${staged}" --version < /dev/null)" || fail "favo ${version} does not start on this computer, so it was not installed."
  mv -f "${staged}" "${bin}/favo"
  echo "favo ${installed} is at ${bin}/favo"

  folder="${bin}"
  if [[ -z "${FAVO_INSTALL_DIR:-}" ]]; then
    folder="${HOME}/.local/bin"
    mkdir -p "${folder}"
    previous="$(readlink "${link}" || true)"
    [[ -z "${previous}" || "${previous}" == "${bin}/favo" ]] ||
      echo "${link} opened ${previous} until now. It opens this favo instead."
    ln -sfn "${bin}/favo" "${link}"
  fi
  explain_path "${folder}"

  echo
  echo "Next:"
  echo "  favo            open the comb"
  echo "  favo add work   add an account"
  echo "  favo update     update favo, here and on your other machines"
}

main "$@"
