#!/bin/sh
set -e

export ELECTRON_OZONE_PLATFORM_HINT="${ELECTRON_OZONE_PLATFORM_HINT:-auto}"

exec electron /usr/lib/crazypulse "$@"
