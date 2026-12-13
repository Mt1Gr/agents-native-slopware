# Local to this Bash call. Child processes and uv itself see the original PATH.
pip() { echo 'Use uv add for project dependencies or uv run --with for a one-off.' >&2; return 1; }
pip3() { pip "$@"; }
poetry() { echo 'Use uv add, uv sync or uv run instead of poetry.' >&2; return 1; }
python() {
  case "${1-}" in
    -m) local module=${2-} ;;
    -m*) local module=${1#-m} ;;
    *) local module= ;;
  esac
  case "$module" in
    pip) pip; return 1 ;;
    venv) echo 'Use uv venv instead of python -m venv.' >&2; return 1 ;;
    py_compile) echo 'Use uv run python -m ast FILE >/dev/null for a syntax check.' >&2; return 1 ;;
  esac
  command uv run python "$@"
}
python3() { python "$@"; }
