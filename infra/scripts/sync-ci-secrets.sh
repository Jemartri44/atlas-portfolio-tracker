#!/usr/bin/env bash
# Derives the GitHub secrets that carry the `tfvars` and the `backend.hcl` of one environment
# from the local files, which are the source (ADR-0034, note of 2026-12-12). A person runs it,
# on a terminal, after changing either file; the CI never sees anything else.
#
# usage: sync-ci-secrets.sh --env dev|prod [--dry-run]
#
# Reads, from $ATLAS_PRIVATE_DIR (default ~/personal/atlas/privado), `terraform/<env>/`:
#   stack.tfvars         the variables of the stack (infra/envs/<env>/terraform.tfvars.example)
#   backend.hcl          the backend of the stack (infra/envs/<env>/backend.hcl.example)
#   terraform.tfvars     the one of the bootstrap of the environment; only `domain` and
#                        `mail_sender` are compared with the stack's, because nothing else does
# and sets ATLAS_PLAN_<ENV>_{TFVARS,BACKEND}_B64 and ATLAS_<ENV>_{TFVARS,BACKEND}_B64 (`dev`
# at the repository; `prod` the plan ones at the repository and the deploy ones in the
# environment `prod`, never at the repository: docs/runbooks/bootstrap-and-ci.md).
#
# It prints names and never a value: the content goes from the file to `gh` through a pipe,
# so it is in no argument, no variable and no log. `--dry-run` checks the files and prints the
# names it would set. Without it, `gh` has to be authenticated, the repository of this clone is
# said, and the environment has to be typed on a terminal. A failure half way leaves the first
# secrets set: run it again whole.
set -euo pipefail

die() { printf '%s\n' "$1" >&2; exit "${2:-1}"; }

env_name="" dry=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env) env_name="${2:-}"; shift 2 || die "falta el valor de --env" 64 ;;
    --dry-run) dry=1; shift ;;
    *) die "uso: sync-ci-secrets.sh --env dev|prod [--dry-run]" 64 ;;
  esac
done
case "$env_name" in dev | prod) ;; *) die "uso: sync-ci-secrets.sh --env dev|prod [--dry-run]" 64 ;; esac

root="${ATLAS_PRIVATE_DIR:-$HOME/personal/atlas/privado}/terraform/$env_name"
stack="$root/stack.tfvars" backend="$root/backend.hcl" bootstrap="$root/terraform.tfvars"
for file in "$stack" "$backend" "$bootstrap"; do
  [ -s "$file" ] || die "falta $(basename "$file") de $env_name, o esta vacio" 2
done

# The value of a top-level `key = "value"` line, without quotes, or nothing.
value_of() { sed -n -E "s/^[[:space:]]*$2[[:space:]]*=[[:space:]]*\"?([^\"#]*[^\"#[:space:]])\"?[[:space:]]*(#.*)?\$/\1/p" "$1" | head -n 1; }
for key in domain mail_sender; do
  a="$(value_of "$stack" "$key")"
  b="$(value_of "$bootstrap" "$key")"
  [ -n "$a" ] && [ -n "$b" ] || die "$env_name: falta $key en stack.tfvars o en terraform.tfvars" 2
  [ "$a" = "$b" ] || die "$env_name: $key no es igual en stack.tfvars y en terraform.tfvars del bootstrap: no se ha tocado nada." 2
done

upper="$(printf '%s' "$env_name" | tr '[:lower:]' '[:upper:]')"
# name:file:whether it goes in the environment `prod`
targets=("ATLAS_PLAN_${upper}_TFVARS_B64:$stack:" "ATLAS_PLAN_${upper}_BACKEND_B64:$backend:")
if [ "$env_name" = prod ]; then
  targets+=("ATLAS_PROD_TFVARS_B64:$stack:--env prod" "ATLAS_PROD_BACKEND_B64:$backend:--env prod")
else
  targets+=("ATLAS_DEV_TFVARS_B64:$stack:" "ATLAS_DEV_BACKEND_B64:$backend:")
fi

if [ "$dry" = 1 ]; then
  for target in "${targets[@]}"; do printf 'pondria %s\n' "${target%%:*}"; done
  exit 0
fi
[ -t 0 ] || die "$env_name: hace falta teclear el entorno y no hay terminal: no se ha tocado nada." 4
gh auth status >/dev/null 2>&1 || die "gh no esta autenticado: ejecuta «gh auth login» y vuelve a empezar. No se ha tocado nada." 1
# The repository of THIS clone, said before asking: `gh` would otherwise take the one of the
# current directory, and production values would go wherever that points.
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")" && gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null)" || die "no se ha podido saber el repositorio de este clon. No se ha tocado nada." 1
[ -n "$repo" ] || die "no se ha podido saber el repositorio de este clon. No se ha tocado nada." 1
printf 'Subir %d secretos de %s a GitHub (%s) desde los ficheros locales. Escribe «%s» para seguir: ' "${#targets[@]}" "$env_name" "$repo" "$env_name"
read -r typed || typed=""
[ "$typed" = "$env_name" ] || { printf '%s\n' "Cancelado: no se ha tocado nada."; exit 0; }
for target in "${targets[@]}"; do
  name="${target%%:*}"
  rest="${target#*:}"
  file="${rest%%:*}"
  scope="${rest#*:}"
  # shellcheck disable=SC2086  # `scope` is `--env prod` or empty, written above
  base64 -w0 "$file" | gh secret set "$name" --repo "$repo" $scope >/dev/null 2>&1 || die "$name: gh no ha podido guardarlo (su salida no se publica). Los anteriores ya estan subidos: vuelve a ejecutarlo entero." 1
  printf 'guardado %s\n' "$name"
done
