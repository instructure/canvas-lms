# shellcheck shell=bash
# OpenLMS: environment for running Canvas natively on macOS (Apple Silicon).
# Source this before any bundle / rails / yarn command:
#   source script/openlms/env.sh

BREW_PREFIX="${BREW_PREFIX:-$(brew --prefix 2>/dev/null || echo /opt/homebrew)}"

export PATH="$BREW_PREFIX/opt/ruby@3.4/bin:$BREW_PREFIX/opt/postgresql@17/bin:$BREW_PREFIX/bin:$PATH"
# gems installed with `gem install` / bundler binstubs for ruby 3.4
RUBY_API_VERSION="$(ruby -e 'print RbConfig::CONFIG["ruby_version"]' 2>/dev/null)"
export PATH="$HOME/.gem/ruby/$RUBY_API_VERSION/bin:$BREW_PREFIX/lib/ruby/gems/$RUBY_API_VERSION/bin:$PATH"

# native extensions: pg, ffi-icu, mimemagic
export PKG_CONFIG_PATH="$BREW_PREFIX/opt/icu4c/lib/pkgconfig:$BREW_PREFIX/opt/libpq/lib/pkgconfig:${PKG_CONFIG_PATH:-}"
export LDFLAGS="-L$BREW_PREFIX/opt/icu4c/lib ${LDFLAGS:-}"
export CPPFLAGS="-I$BREW_PREFIX/opt/icu4c/include ${CPPFLAGS:-}"
export FREEDESKTOP_MIME_TYPES_PATH="$BREW_PREFIX/share/mime/packages/freedesktop.org.xml"
# ffi-icu looks for libicu via this var
export FFI_ICU_LIB="$BREW_PREFIX/opt/icu4c/lib"
export DYLD_FALLBACK_LIBRARY_PATH="$BREW_PREFIX/opt/icu4c/lib:$BREW_PREFIX/lib:${DYLD_FALLBACK_LIBRARY_PATH:-}"

# Where OpenLMS keeps its local database, redis and uploaded files.
export OPENLMS_HOME="${OPENLMS_HOME:-$HOME/Library/Application Support/OpenLMS}"
export OPENLMS_PG_PORT="${OPENLMS_PG_PORT:-54329}"
export OPENLMS_REDIS_PORT="${OPENLMS_REDIS_PORT:-63799}"
export OPENLMS_WEB_PORT="${OPENLMS_WEB_PORT:-3939}"
export PGHOST="${PGHOST:-localhost}"
export PGPORT="$OPENLMS_PG_PORT"

export CANVAS_BUILD_CONCURRENCY="${CANVAS_BUILD_CONCURRENCY:-4}"
export DISABLE_SPRING=1
export SUPPRESS_RUBY_WARNING=1

# Canvas pins Yarn classic (1.x). Use a private copy so a global Yarn 4 is untouched.
OPENLMS_REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/../.." && pwd)"
export OPENLMS_REPO_ROOT
if [ -x "$OPENLMS_REPO_ROOT/vendor/openlms-tools/node_modules/.bin/yarn" ]; then
  export PATH="$OPENLMS_REPO_ROOT/vendor/openlms-tools/node_modules/.bin:$PATH"
fi

export OPENLMS_PG_USER="${OPENLMS_PG_USER:-${USER:-postgres}}"
export RAILS_ENV="${RAILS_ENV:-development}"

# Per-install secrets (encryption keys, generated admin password), created by setup.
if [ -f "$OPENLMS_HOME/secrets.env" ]; then
  # shellcheck disable=SC1091
  source "$OPENLMS_HOME/secrets.env"
fi

# macOS aborts forked Ruby processes that touch Objective-C classes (Parallel,
# delayed_job, puma workers). Canvas forks a lot, so opt out of that check.
export OBJC_DISABLE_INITIALIZE_FORK_SAFETY=YES

# Apps launched from the Dock get no locale; Postgres refuses to start without
# one ("postmaster became multithreaded during startup") and Ruby needs UTF-8.
export LANG="${LANG:-en_US.UTF-8}"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"
